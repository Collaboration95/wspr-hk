// Speech-to-text.
// - Browser Web Speech API (no key) gives live interim text.
// - At the same time MediaRecorder keeps the audio (audioBlob), so the doctor's own voice can be replayed.
// - If the server has an STT key (config.stt), the recording is converted to 16 kHz mono WAV, sent to
//   POST /api/stt, and the server transcript wins; on any error we keep the browser text.
// - With no Web Speech API (Firefox) but a server STT key, it still works: record → server.
import type { Lang } from '../../shared/types';
import { useStore } from '../store';
import { transcribeRemote } from './api';
import { toWav16k } from './wav';

export interface ListenResult { text: string; audioBlob?: Blob }
export interface ListenOptions {
  lang: Lang;
  onInterim?: (text: string) => void;
  signal?: AbortSignal;
  /** Hard cap on the turn. Default 30 s. */
  maxMs?: number;
  /** Override the browser recogniser language. Default: en → en-IN, ta → ta-IN, hi → hi-IN. */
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
}

export type RecognitionLang = 'ta-IN' | 'en-IN' | 'hi-IN';
const REC_LANG: Record<Lang, RecognitionLang> = { ta: 'ta-IN', en: 'en-IN', hi: 'hi-IN' };

/** Suggested defaults. Doctor Tanglish: en-IN catches English drug names best. Patient: Tamil. */
export const DOCTOR_LANG: Lang = 'en';
export const PATIENT_LANG: Lang = 'ta';

export type SttErrorCode = 'unsupported' | 'permission' | 'no-mic' | 'network' | 'aborted' | 'busy';
const FRIENDLY: Record<SttErrorCode, string> = {
  unsupported: 'Voice input is not supported in this browser. Use Chrome or Edge, or type instead.',
  permission: 'Microphone permission was denied. Allow the mic in the address bar, or type instead.',
  'no-mic': 'No microphone found. Plug one in, or type instead.',
  network: 'Speech service could not be reached. Check the connection, or type instead.',
  aborted: 'Listening was cancelled.',
  busy: 'Already listening.',
};

/** Typed error with a friendly `message` the UI can show as-is. */
export class SttError extends Error {
  constructor(public code: SttErrorCode, detail?: string) {
    super(FRIENDLY[code]);
    this.name = 'SttError';
    if (detail) this.detail = detail;
  }
  detail?: string;
}

// ---------- capability checks ----------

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

// ---------- mic level + listening state subscriptions ----------

const levelSubs = new Set<(level: number) => void>();
const stateSubs = new Set<(listening: boolean) => void>();

/** Live mic level 0..1 while listen() runs (0 when it stops). Returns unsubscribe. */
export function onMicLevel(cb: (level: number) => void): () => void {
  levelSubs.add(cb);
  return () => levelSubs.delete(cb);
}

/** Fires true/false when listening starts/stops. Returns unsubscribe. */
export function onListeningChange(cb: (listening: boolean) => void): () => void {
  stateSubs.add(cb);
  return () => stateSubs.delete(cb);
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

// ---------- listen ----------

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

/** Listen for one turn. Resolves { text, audioBlob }. `text` may be '' if nothing was heard.
 *  Rejects with SttError (friendly `.message`) for unsupported / permission / no-mic / network / aborted. */
export async function listen(opts: ListenOptions): Promise<ListenResult> {
  const Rec = recCtor();
  const serverStt = (opts.useServer ?? true) && !!useStore.getState().config.stt;
  if (!Rec && !(canRecord() && serverStt)) throw new SttError('unsupported');
  if (opts.signal?.aborted) throw new SttError('aborted');
  if (active) active.abort(); // one turn at a time: the newest wins

  const mode = opts.mode ?? 'auto';
  const maxMs = opts.maxMs ?? 30_000;
  const silenceMs = opts.silenceMs ?? 1800;
  const noSpeechMs = opts.noSpeechMs ?? 8000;

  // 1. Mic stream for recording + level meter (optional when the recogniser exists).
  let stream: MediaStream | null = null;
  if (canRecord()) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      const err = mediaErr(e);
      if (!Rec || err.code === 'permission') throw err; // the recogniser would be denied too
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
    const maxTimer = setTimeout(() => finish(), maxMs);

    // --- recorder ---
    let recorder: MediaRecorder | null = null;
    const chunks: Blob[] = [];
    if (stream) {
      try {
        const mime = pickMime();
        recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        recorder.start(250);
      } catch {
        recorder = null;
      }
    }

    // --- level meter (also drives silence detection when there is no recogniser) ---
    let ac: AudioContext | null = null;
    let raf = 0;
    let lastLoud = Date.now();
    const emitLevel = (l: number) => {
      opts.onMicLevel?.(l);
      levelSubs.forEach((cb) => {
        try {
          cb(l);
        } catch {
          /* ignore */
        }
      });
    };
    if (stream) {
      try {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        ac = new AC();
        const an = ac.createAnalyser();
        an.fftSize = 1024;
        ac.createMediaStreamSource(stream).connect(an);
        const buf = new Float32Array(an.fftSize);
        let lastEmit = 0;
        const tick = () => {
          an.getFloatTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
          const level = Math.min(1, Math.sqrt(sum / buf.length) * 6);
          const now = Date.now();
          if (level > 0.08) {
            lastLoud = now;
            if (!Rec) markSpeech();
          }
          if (!Rec && mode === 'auto' && heardSpeech && now - lastLoud > silenceMs) return finish();
          if (now - lastEmit > 50) {
            emitLevel(level);
            lastEmit = now;
          }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      } catch {
        ac = null;
      }
    }

    const armSilence = (ms: number) => {
      if (mode !== 'auto') return;
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => finish(), ms);
    };
    function markSpeech() {
      heardSpeech = true;
      if (Rec) armSilence(silenceMs);
      else clearTimeout(silenceTimer); // no recogniser: the level meter handles end-of-speech
    }
    armSilence(noSpeechMs);

    const onAbortSignal = () => abort();
    opts.signal?.addEventListener('abort', onAbortSignal);

    // --- browser recogniser ---
    const startRec = () => {
      if (!Rec || ended) return;
      try {
        rec = new Rec();
        rec.lang = opts.recognitionLang ?? REC_LANG[opts.lang] ?? 'en-IN';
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
          // 'no-speech' and 'aborted' are normal endings
        };
        rec.onend = () => {
          recRunning = false;
          if (ended) return;
          if (recError) {
            // Network failure is survivable when we are recording for the server.
            if (recError.code === 'network' && recorder && serverStt) return;
            return finish();
          }
          // Chrome ends continuous sessions on its own after a pause; keep going in manual mode
          // or while the silence timer still allows it.
          if (mode === 'manual' || !heardSpeech) startRec();
          else finish();
        };
        rec.start();
        recRunning = true;
      } catch (e) {
        recError = recError ?? new SttError('unsupported', String(e));
        if (!(recorder && serverStt)) finish();
      }
    };
    startRec();

    active = { finish: () => finish(), abort: () => abort() };
    stateSubs.forEach((cb) => cb(true));

    // --- teardown ---
    function cleanup(): Promise<Blob | undefined> {
      ended = true;
      clearTimeout(maxTimer);
      clearTimeout(silenceTimer);
      cancelAnimationFrame(raf);
      opts.signal?.removeEventListener('abort', onAbortSignal);
      emitLevel(0);
      if (active) {
        active = null;
        stateSubs.forEach((cb) => cb(false));
      }
      if (rec && recRunning) {
        try {
          rec.stop();
        } catch {
          /* ignore */
        }
      }
      void ac?.close().catch(() => undefined);
      return new Promise((res) => {
        const done = () => {
          stream?.getTracks().forEach((t) => t.stop());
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
      // Give the recogniser a moment to deliver its last final result after stop().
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

      if (serverStt && audioBlob && audioBlob.size > 2000) {
        try {
          const wav = await toWav16k(audioBlob);
          const remote = await transcribeRemote(wav, opts.lang);
          if (remote?.text) text = remote.text.trim();
        } catch (e) {
          console.warn('[stt] server transcription failed, using browser text', e);
        }
      }

      if (!text && recError && recError.code !== 'network') return reject(recError);
      if (!text && recError?.code === 'network' && !serverStt) return reject(recError);
      resolve({ text, audioBlob });
    }
  });
}

/** Convenience: record until stopListening() (or maxMs / signal), e.g. a hold-to-talk or tap-to-stop button. */
export function recordUntilStop(opts: Omit<ListenOptions, 'mode'>): Promise<ListenResult> {
  return listen({ maxMs: 120_000, ...opts, mode: 'manual' });
}
