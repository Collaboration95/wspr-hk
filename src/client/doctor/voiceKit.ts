// Doctor-side voice helpers: guarded, never-throwing wrappers over the shared voice modules, plus a beep.
import * as stt from '../voice/stt';
import * as tts from '../voice/tts';
import type { Lang } from '../../shared/types';

/** Optional functions the voice agent may add; guard every call. */
type SttExtras = {
  canListen?: () => boolean;
  onMicLevel?: (cb: (level: number) => void) => (() => void) | void;
  stopListening?: () => void;
};
type TtsExtras = { stopSpeaking?: () => void };

const sttX = stt as unknown as SttExtras;
const ttsX = tts as unknown as TtsExtras;

/** Can listen() work here at all (browser recogniser, or recording + server STT key)? */
export const sttSupported = () => {
  try {
    return typeof sttX.canListen === 'function' ? sttX.canListen() : stt.sttSupported();
  } catch {
    return false;
  }
};

export function onMicLevel(cb: (level: number) => void): () => void {
  if (typeof sttX.onMicLevel !== 'function') return () => {};
  try {
    const off = sttX.onMicLevel(cb);
    return typeof off === 'function' ? off : () => {};
  } catch {
    return () => {};
  }
}

export function stopListening(): boolean {
  if (typeof sttX.stopListening !== 'function') return false;
  try {
    sttX.stopListening();
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking() {
  try {
    if (typeof ttsX.stopSpeaking === 'function') ttsX.stopSpeaking();
    else if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  } catch {
    /* ignore */
  }
}

/** speak() that never throws and never hangs forever (cap at ~len-based timeout). */
export async function say(text: string, lang: Lang): Promise<void> {
  if (!text) return;
  const cap = 4000 + text.length * 120;
  let timedOut = false;
  try {
    await Promise.race([
      tts.speak(text, lang),
      new Promise<void>((r) =>
        setTimeout(() => {
          timedOut = true;
          r();
        }, cap),
      ),
    ]);
    if (timedOut) stopSpeaking();
  } catch {
    /* ignore */
  }
}

export interface ListenOutcome {
  text: string;
  audioBlob?: Blob;
  interim: string;
  /** Friendly error message (permission, no mic, unsupported…); undefined when it simply heard nothing. */
  error?: string;
  aborted?: boolean;
}

/** listen() that never throws; falls back to the last interim text when the final is empty. */
export async function hear(opts: stt.ListenOptions): Promise<ListenOutcome> {
  let interim = '';
  try {
    const r = await stt.listen({
      ...opts,
      onInterim: (t) => {
        interim = t;
        opts.onInterim?.(t);
      },
    });
    const text = (r?.text ?? '').trim() || interim.trim();
    return { text, audioBlob: r?.audioBlob, interim };
  } catch (e) {
    const code = (e as { code?: string })?.code;
    const aborted = code === 'aborted' || !!opts.signal?.aborted;
    const msg = e instanceof Error ? e.message : undefined;
    return { text: interim.trim(), interim, aborted, error: aborted ? undefined : msg };
  }
}

let ctx: AudioContext | null = null;
function audioCtx(): AudioContext | null {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = ctx ?? new AC();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** Short two-tone "your turn" beep. */
export function beep(): Promise<void> {
  const c = audioCtx();
  if (!c) return Promise.resolve();
  const t0 = c.currentTime;
  const tone = (freq: number, start: number, dur: number) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t0 + start);
    g.gain.exponentialRampToValueAtTime(0.25, t0 + start + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur);
    o.connect(g).connect(c.destination);
    o.start(t0 + start);
    o.stop(t0 + start + dur + 0.02);
  };
  tone(880, 0, 0.12);
  tone(1320, 0.13, 0.14);
  return new Promise((r) => setTimeout(r, 320));
}
