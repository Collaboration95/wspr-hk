// Speech-to-text turn helper (legacy-compatible API built on top of the shared level bus and /api/stt).
// For new Round 2 UI components, prefer `createRecorder` and `simulateSpeech` from `src/client/voice/index.ts`.
import type { Lang } from '../../shared/types';
import { useStore } from '../store';
import { sttRequest } from './api';
import { attachLevelMeter, emitListening, onListeningChange, onMicLevel } from './levels';
import type { SttLang, SttProviderName, WordTiming } from './types';
import { toWav16k } from './wav';

export { onListeningChange, onMicLevel };

export interface ListenResult {
  text: string;
  audioBlob?: Blob;
  words?: WordTiming[];
  language?: string;
  provider?: SttProviderName;
}

export interface ListenOptions {
  lang: Lang | SttLang;
  onInterim?: (text: string) => void;
  signal?: AbortSignal;
  /** Hard cap on the turn. Default 30 s. */
  maxMs?: number;
  /** Override the browser recogniser language. */
  recognitionLang?: RecognitionLang;
  /** End after this much silence once speech has started. Default 1800 ms. Ignored in 'manual' mode. */
  silenceMs?: number;
  /** End if nothing is heard at all for this long. Default 8000 ms. Ignored in 'manual' mode. */
  noSpeechMs?: number;
  /** 'auto' (default): end on silence. 'manual': keep listening until stopListening(), signal or maxMs. */
  mode?: 'auto' | 'manual';
  /** Per-call mic level callback (0..1). Same data as onMicLevel(). */
  onMicLevel?: (level: number) => void;
  /** Send the recording to /api/stt when a server key is set. Default true. */
  useServer?: boolean;
  /** Optional custom MediaStream (virtual mic). */
  stream?: MediaStream;
}

export type RecognitionLang = 'ta-IN' | 'en-IN' | 'kn-IN' | 'hi-IN';
const REC_LANG: Record<string, RecognitionLang> = {
  auto: 'ta-IN',
  ta: 'ta-IN',
  en: 'en-IN',
  kn: 'kn-IN',
  hi: 'hi-IN',
};

/** Suggested defaults. */
export const DOCTOR_LANG: Lang = 'en';
export const PATIENT_LANG: Lang = 'ta';

export type SttErrorCode = 'unsupported' | 'permission' | 'no-mic' | 'network' | 'aborted' | 'busy';
const FRIENDLY: Record<SttErrorCode, string> = {
  unsupported: 'Voice input is not supported in this browser. Use Chrome or Edge.',
  permission: 'Microphone permission was denied. Allow the mic in the address bar.',
  'no-mic': 'No microphone found. Plug one in.',
  network: 'Speech service could not be reached. Check the connection.',
  aborted: 'Listening was cancelled.',
  busy: 'Already listening.',
};

/** Typed error with a friendly `message` the UI can show as-is. */
export class SttError extends Error {
  constructor(
    public code: SttErrorCode,
    detail?: string,
  ) {
    super(FRIENDLY[code]);
    this.name = 'SttError';
    if (detail) this.detail = detail;
  }
  detail?: string;
}

type RecCtor = new () => SpeechRecognitionLike;
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function recCtor(): RecCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const canRecord = () =>
  typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

/** True when the browser has its own speech recogniser (Chrome, Edge, Safari). */
export function sttSupported(): boolean {
  return typeof window !== 'undefined' && ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window);
}

/** True when listen() can work at all here: a browser recogniser, or recording + a server STT key. */
export function canListen(): boolean {
  return sttSupported() || (canRecord() && !!useStore.getState().config.stt);
}

let active: { finish: () => void; abort: () => void } | null = null;
export const isListening = () => active !== null;

/** Finish the current turn now and resolve listen() with what was heard so far. */
export function stopListening(): void {
  active?.finish();
}

/** Cancel the current turn; listen() rejects with SttError('aborted'). */
export function abortListening(): void {
  active?.abort();
}

function pickMime(): string | undefined {
  const opts = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return opts.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(m));
}

function mediaErr(e: unknown): SttError {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return new SttError('permission', name);
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return new SttError('no-mic', name);
  return new SttError('permission', String(e));
}

/** Listen for one turn. Resolves { text, audioBlob, words, language, provider }. */
export async function listen(opts: ListenOptions): Promise<ListenResult> {
  const Rec = opts.stream ? null : recCtor();
  const serverStt = (opts.useServer ?? true) && !!useStore.getState().config.stt;
  if (!Rec && !opts.stream && !(canRecord() && serverStt)) throw new SttError('unsupported');
  if (opts.signal?.aborted) throw new SttError('aborted');
  if (active) active.abort();

  const mode = opts.mode ?? 'auto';
  const maxMs = opts.maxMs ?? 30_000;
  const silenceMs = opts.silenceMs ?? 1800;
  const noSpeechMs = opts.noSpeechMs ?? 8000;

  let stream: MediaStream | null = opts.stream ?? null;
  const ownsStream = !opts.stream;
  if (!stream && canRecord()) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      const err = mediaErr(e);
      if (!Rec || err.code === 'permission') throw err;
    }
  }

  return new Promise<ListenResult>((resolve, reject) => {
    let finalText = '';
    let interimText = '';
    let heardSpeech = false;
    let ended = false;
    let recError: SttError | null = null;
    let rec: SpeechRecognitionLike | null = null;
    let recRunning = false;
    let silenceTimer: ReturnType<typeof setTimeout> | undefined;
    const maxTimer = setTimeout(() => void finish(), maxMs);

    let recorder: MediaRecorder | null = null;
    const chunks: Blob[] = [];
    if (stream && typeof MediaRecorder !== 'undefined') {
      try {
        const mime = pickMime();
        recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        recorder.start(250);
      } catch {
        recorder = null;
      }
    }

    let lastLoud = Date.now();
    const armSilence = (ms: number) => {
      if (mode !== 'auto') return;
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => void finish(), ms);
    };
    function markSpeech() {
      heardSpeech = true;
      if (Rec) armSilence(silenceMs);
      else clearTimeout(silenceTimer);
    }
    armSilence(noSpeechMs);

    const meter = stream
      ? attachLevelMeter(stream, (level) => {
          opts.onMicLevel?.(level);
          const now = Date.now();
          if (level > 0.08) {
            lastLoud = now;
            if (!Rec) markSpeech();
          }
          if (!Rec && mode === 'auto' && heardSpeech && now - lastLoud > silenceMs) {
            void finish();
          }
        })
      : null;

    const onAbortSignal = () => abort();
    opts.signal?.addEventListener('abort', onAbortSignal);

    const startRec = () => {
      if (!Rec || ended) return;
      try {
        rec = new Rec();
        rec.lang = opts.recognitionLang ?? REC_LANG[opts.lang] ?? 'ta-IN';
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 1;
        rec.onresult = (e: any) => {
          let interim = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const r = e.results[i];
            const t = r[0]?.transcript ?? '';
            if (r.isFinal) finalText = `${finalText} ${t}`.replace(/\s+/g, ' ').trim();
            else interim += t;
          }
          interimText = interim.trim();
          markSpeech();
          try {
            opts.onInterim?.(`${finalText} ${interimText}`.trim());
          } catch {
            /* ignore */
          }
        };
        rec.onerror = (e: any) => {
          const code = e?.error as string;
          if (code === 'not-allowed' || code === 'service-not-allowed') recError = new SttError('permission', code);
          else if (code === 'audio-capture') recError = new SttError('no-mic', code);
          else if (code === 'network') recError = new SttError('network', code);
        };
        rec.onend = () => {
          recRunning = false;
          if (ended) return;
          if (recError) {
            if (recError.code === 'network' && recorder && serverStt) return;
            return void finish();
          }
          if (mode === 'manual' || !heardSpeech) startRec();
          else void finish();
        };
        rec.start();
        recRunning = true;
      } catch (e) {
        recError = recError ?? new SttError('unsupported', String(e));
        if (!(recorder && serverStt)) void finish();
      }
    };
    startRec();

    active = { finish: () => void finish(), abort: () => abort() };
    emitListening(true);

    function cleanup(): Promise<Blob | undefined> {
      ended = true;
      clearTimeout(maxTimer);
      clearTimeout(silenceTimer);
      opts.signal?.removeEventListener('abort', onAbortSignal);
      meter?.stop();
      if (active) {
        active = null;
        emitListening(false);
      }
      if (rec && recRunning) {
        try {
          rec.stop();
        } catch {
          /* ignore */
        }
      }
      return new Promise((res) => {
        const done = () => {
          if (ownsStream) stream?.getTracks().forEach((t) => t.stop());
          res(chunks.length ? new Blob(chunks, { type: recorder?.mimeType || 'audio/webm' }) : undefined);
        };
        if (recorder && recorder.state !== 'inactive') {
          recorder.onstop = done;
          try {
            recorder.stop();
          } catch {
            done();
          }
        } else done();
      });
    }

    function abort() {
      if (ended) return;
      if (rec) {
        try {
          rec.abort();
        } catch {
          /* ignore */
        }
      }
      void cleanup();
      reject(new SttError('aborted'));
    }

    async function finish() {
      if (ended) return;
      if (rec && recRunning) {
        try {
          rec.stop();
        } catch {
          /* ignore */
        }
        await new Promise((r) => setTimeout(r, 350));
      }
      const audioBlob = await cleanup();
      let text = `${finalText} ${interimText}`.replace(/\s+/g, ' ').trim();
      let words: WordTiming[] = [];
      let language: string = opts.lang;
      let provider: SttProviderName = 'browser';

      if (serverStt && audioBlob && audioBlob.size > 2000) {
        try {
          const wav = await toWav16k(audioBlob);
          const remote = await sttRequest(wav, opts.lang);
          if (remote.ok && remote.data.text) {
            text = remote.data.text.trim();
            words = remote.data.words;
            language = remote.data.language;
            provider = remote.data.provider;
          }
        } catch (e) {
          console.warn('[stt] server transcription failed, using browser text', e);
        }
      }

      if (!text && recError && recError.code !== 'network') return reject(recError);
      if (!text && recError?.code === 'network' && !serverStt) return reject(recError);
      resolve({ text, audioBlob, words, language, provider });
    }
  });
}

/** Convenience: record until stopListening() (or maxMs / signal), e.g. a hold-to-talk or tap-to-stop button. */
export function recordUntilStop(opts: Omit<ListenOptions, 'mode'>): Promise<ListenResult> {
  return listen({ maxMs: 120_000, ...opts, mode: 'manual' });
}
