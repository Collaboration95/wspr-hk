// Stream-agnostic audio recorder: accepts ANY MediaStream (real mic or virtual MediaStreamDestination)
// → 16 kHz mono WAV, live level (0..1), optional browser SpeechRecognition interim text, and /api/stt final text.
import { sttRequest } from './api';
import { attachLevelMeter, emitListening, type LevelMeterHandle } from './levels';
import type {
  RecorderOptions,
  RecorderState,
  RecordingResult,
  SttLang,
  VoiceRecorder,
} from './types';
import {
  TARGET_SAMPLE_RATE,
  concatFloat32,
  encodeWav,
  resampleLinear,
  toWav16k,
  wav16kDurationSec,
} from './wav';

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecCtor = new () => SpeechRecognitionLike;

function getSpeechRecCtor(): RecCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const BCP47_BY_LANG: Record<SttLang, string> = {
  auto: 'ta-IN',
  ta: 'ta-IN',
  tam: 'ta-IN',
  en: 'en-IN',
  eng: 'en-IN',
  hi: 'hi-IN',
  hin: 'hi-IN',
  kn: 'kn-IN',
  kan: 'kn-IN',
};

function pickRecorderMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  return candidates.find((m) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m));
}

/**
 * Create a voice recorder bound to any MediaStream (or the user's real microphone if `opts.stream` is omitted).
 * Captures audio → 16 kHz mono WAV, emits live 0..1 levels, optionally runs browser SpeechRecognition for interim
 * text, and submits the 16 kHz WAV to POST /api/stt on stop() (falling back to browser transcript).
 */
export function createRecorder(opts: RecorderOptions = {}): VoiceRecorder {
  const lang: SttLang = opts.lang ?? 'tam';
  const transcribeOnStop = opts.transcribeOnStop ?? true;
  const maxMs = opts.maxMs ?? 120_000;

  let state: RecorderState = 'idle';
  let stream: MediaStream | null = opts.stream ?? null;
  let ownsStream = !opts.stream;
  let mediaRecorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];
  let levelMeter: LevelMeterHandle | null = null;
  let maxTimer: ReturnType<typeof setTimeout> | null = null;

  // Fallback PCM capture (used if MediaRecorder is unavailable or decodeAudioData fails on tiny/exotic blobs).
  let pcmContext: AudioContext | null = null;
  let pcmProcessor: ScriptProcessorNode | null = null;
  let pcmChunks: Float32Array[] = [];
  let pcmSampleRate = 48_000;

  // Browser SpeechRecognition (interim text + offline fallback).
  let rec: SpeechRecognitionLike | null = null;
  let recRunning = false;
  let finalBrowserText = '';
  let interimBrowserText = '';
  let stoppedFlag = false;

  const useBrowserRec = opts.browserRecognition ?? !opts.stream;

  function stopBrowserRec(abortMode: boolean): void {
    if (!rec) return;
    const r = rec;
    rec = null;
    recRunning = false;
    try {
      if (abortMode) r.abort();
      else r.stop();
    } catch {
      /* ignore */
    }
  }

  function startBrowserRec(): void {
    if (!useBrowserRec || stoppedFlag) return;
    const Ctor = getSpeechRecCtor();
    if (!Ctor) return;
    try {
      const r = new Ctor();
      r.lang = opts.recognitionLang ?? BCP47_BY_LANG[lang] ?? 'ta-IN';
      r.continuous = true;
      r.interimResults = true;
      r.maxAlternatives = 1;
      r.onresult = (e: any) => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const item = e.results[i];
          const t = item?.[0]?.transcript ?? '';
          if (item?.isFinal) {
            finalBrowserText = `${finalBrowserText} ${t}`.replace(/\s+/g, ' ').trim();
          } else {
            interim += t;
          }
        }
        interimBrowserText = interim.trim();
        const combined = `${finalBrowserText} ${interimBrowserText}`.replace(/\s+/g, ' ').trim();
        try {
          opts.onInterim?.(combined);
        } catch {
          /* ignore */
        }
      };
      r.onerror = () => {
        // Ignore browser speech errors while audio recording continues for /api/stt.
      };
      r.onend = () => {
        recRunning = false;
        // Chrome ends continuous recognition after pauses; restart if still recording.
        if (!stoppedFlag && state === 'recording') {
          startBrowserRec();
        }
      };
      r.start();
      rec = r;
      recRunning = true;
    } catch {
      rec = null;
      recRunning = false;
    }
  }

  function startPcmTap(s: MediaStream): void {
    try {
      const AC =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ac = new AC();
      if (ac.state === 'suspended') void ac.resume().catch(() => undefined);
      pcmSampleRate = ac.sampleRate;
      const src = ac.createMediaStreamSource(s);
      // Silent zero-gain sink so ScriptProcessorNode ticks without ever outputting audio to speakers.
      const proc = ac.createScriptProcessor(4096, 1, 1);
      const sink = ac.createGain();
      sink.gain.value = 0;
      proc.onaudioprocess = (ev) => {
        if (stoppedFlag) return;
        const input = ev.inputBuffer.getChannelData(0);
        pcmChunks.push(new Float32Array(input));
      };
      src.connect(proc);
      proc.connect(sink);
      sink.connect(ac.destination);
      pcmContext = ac;
      pcmProcessor = proc;
    } catch {
      pcmContext = null;
      pcmProcessor = null;
    }
  }

  function stopPcmTap(): void {
    if (pcmProcessor) {
      pcmProcessor.onaudioprocess = null;
      try {
        pcmProcessor.disconnect();
      } catch {
        /* ignore */
      }
      pcmProcessor = null;
    }
    if (pcmContext) {
      void pcmContext.close().catch(() => undefined);
      pcmContext = null;
    }
  }

  const onAbortSignal = () => {
    recorderApi.abort();
  };

  function cleanupHardware(abortMode: boolean): Promise<Blob | null> {
    stoppedFlag = true;
    if (maxTimer) {
      clearTimeout(maxTimer);
      maxTimer = null;
    }
    opts.signal?.removeEventListener('abort', onAbortSignal);
    levelMeter?.stop();
    levelMeter = null;
    stopBrowserRec(abortMode);
    stopPcmTap();
    emitListening(false);

    return new Promise((resolve) => {
      const finishStream = () => {
        if (ownsStream && stream) {
          stream.getTracks().forEach((t) => t.stop());
          stream = null;
        }
        const blob = chunks.length
          ? new Blob(chunks, { type: mediaRecorder?.mimeType || 'audio/webm' })
          : null;
        mediaRecorder = null;
        resolve(blob);
      };

      if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        const mr = mediaRecorder;
        mr.onstop = finishStream;
        try {
          mr.stop();
        } catch {
          finishStream();
        }
      } else {
        finishStream();
      }
    });
  }

  async function buildWav16k(recordedBlob: Blob | null): Promise<Blob> {
    if (recordedBlob && recordedBlob.size > 0) {
      try {
        return await toWav16k(recordedBlob);
      } catch (e) {
        console.warn('[recorder] MediaRecorder decode failed, falling back to PCM tap', e);
      }
    }
    if (pcmChunks.length > 0) {
      const merged = concatFloat32(pcmChunks);
      const resampled = resampleLinear(merged, pcmSampleRate, TARGET_SAMPLE_RATE);
      return encodeWav(resampled, TARGET_SAMPLE_RATE);
    }
    // Empty fallback (0.1s silence WAV so callers still receive valid WAV bytes).
    return encodeWav(new Float32Array(1600), TARGET_SAMPLE_RATE);
  }

  const recorderApi: VoiceRecorder = {
    get state(): RecorderState {
      return state;
    },
    get level(): number {
      return levelMeter?.getLevel() ?? 0;
    },

    async start(): Promise<void> {
      if (state === 'recording') return;
      if (opts.signal?.aborted) throw new Error('Recording aborted');

      stoppedFlag = false;
      chunks = [];
      pcmChunks = [];
      finalBrowserText = '';
      interimBrowserText = '';

      if (!stream) {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          throw new Error('Microphone capture is not supported in this browser');
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        ownsStream = true;
      }

      state = 'recording';
      emitListening(true);
      opts.signal?.addEventListener('abort', onAbortSignal, { once: true });

      // Live level meter (works identically for real mic and virtual MediaStreamDestination).
      levelMeter = attachLevelMeter(stream, opts.onLevel);

      // Primary recorder: MediaRecorder. Also keep a lightweight PCM tap fallback.
      if (typeof MediaRecorder !== 'undefined') {
        try {
          const mime = pickRecorderMime();
          const mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
          mr.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) chunks.push(ev.data);
          };
          mr.start(200);
          mediaRecorder = mr;
        } catch {
          mediaRecorder = null;
        }
      }
      startPcmTap(stream);

      // Optional browser SpeechRecognition for real-time interim text.
      startBrowserRec();

      if (maxMs > 0 && Number.isFinite(maxMs)) {
        maxTimer = setTimeout(() => {
          if (state === 'recording') void recorderApi.stop();
        }, maxMs);
      }
    },

    async stop(): Promise<RecordingResult> {
      if (state !== 'recording') {
        const emptyWav = encodeWav(new Float32Array(1600), TARGET_SAMPLE_RATE);
        const audioUrl = URL.createObjectURL(emptyWav);
        return {
          text: '',
          words: [],
          language: lang,
          provider: 'browser',
          wavBlob: emptyWav,
          audioBlob: emptyWav,
          audioUrl,
          durationSec: wav16kDurationSec(emptyWav),
        };
      }

      state = 'processing';
      if (rec && recRunning) {
        stopBrowserRec(false);
        await new Promise((r) => setTimeout(r, 250));
      }

      const rawBlob = await cleanupHardware(false);
      const wavBlob = await buildWav16k(rawBlob);
      const audioUrl = URL.createObjectURL(wavBlob);
      const durationSec = wav16kDurationSec(wavBlob);
      const browserText = `${finalBrowserText} ${interimBrowserText}`.replace(/\s+/g, ' ').trim();

      let result: RecordingResult = {
        text: browserText,
        words: [],
        language: lang,
        provider: 'browser',
        wavBlob,
        audioBlob: wavBlob,
        audioUrl,
        durationSec,
      };

      if (transcribeOnStop && wavBlob.size > 100) {
        const remote = await sttRequest(wavBlob, lang);
        if (remote.ok) {
          const remoteText = remote.data.text.trim();
          result = {
            ...result,
            text: remoteText || browserText,
            words: remote.data.words,
            language: remote.data.language || lang,
            provider: remoteText ? remote.data.provider : 'browser',
          };
        } else {
          result = {
            ...result,
            serverError: remote.error,
          };
        }
      }

      state = 'stopped';
      return result;
    },

    abort(): void {
      if (state === 'idle' || state === 'stopped') return;
      state = 'stopped';
      void cleanupHardware(true);
    },
  };

  return recorderApi;
}

/** Convenience helper: create a recorder attached to an existing MediaStream (e.g. virtual mic). */
export function recordFromStream(
  stream: MediaStream,
  opts: Omit<RecorderOptions, 'stream'> = {},
): VoiceRecorder {
  return createRecorder({ ...opts, stream });
}

/** Convenience helper: create a recorder attached to the user's real microphone. */
export function recordFromMic(opts: Omit<RecorderOptions, 'stream'> = {}): VoiceRecorder {
  return createRecorder(opts);
}
