// Thin wrappers over the voice modules, guarding exports other agents may or may not ship
// (stopSpeaking, stopListening, onMicLevel) so this UI works against stubs and real versions alike.
import * as tts from '../voice/tts';
import * as stt from '../voice/stt';
import type { ListenOptions } from '../voice/stt';
import { usePatientUi } from './session';

type TtsMod = { speak: (t: string, lang?: 'ta' | 'hi' | 'en') => Promise<void>; stopSpeaking?: () => void };
type SttMod = { stopListening?: () => void };
const T = tts as unknown as TtsMod;
const S = stt as unknown as SttMod;

export function stopTalking() {
  try {
    if (typeof T.stopSpeaking === 'function') T.stopSpeaking();
    else if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  } catch {
    /* ignore */
  }
}

let token = 0;

/** Speak Tamil/Tanglish text, cancelling anything this phone was saying. `id` marks the bubble as speaking.
 *  Never hangs: a missing voice or a stuck engine resolves after a length-based timeout. */
export async function say(text: string, id: string | null = null): Promise<void> {
  if (!text.trim()) return;
  stopTalking();
  const my = ++token;
  usePatientUi.getState().setSpeaking(id ?? '__sollu');
  const cap = Math.max(3500, text.split(/\s+/).length * 650 + 2500);
  try {
    await Promise.race([T.speak(text, 'ta').catch(() => undefined), new Promise<void>((r) => setTimeout(r, cap))]);
  } finally {
    if (my === token) usePatientUi.getState().setSpeaking(null);
  }
}

export interface Heard {
  text: string;
  audioBlob?: Blob;
}

/** One listening turn in Tamil. Falls back to the last interim text if the turn is cut short. */
export async function listenOnce(o: {
  signal?: AbortSignal;
  maxMs?: number;
  onInterim?: (t: string) => void;
  onLevel?: (l: number) => void;
}): Promise<Heard> {
  let last = '';
  const opts: ListenOptions & { onMicLevel?: (l: number) => void } = {
    lang: 'ta',
    signal: o.signal,
    maxMs: o.maxMs ?? 8000,
    onInterim: (t) => {
      last = t;
      o.onInterim?.(t);
    },
    onMicLevel: o.onLevel,
  };
  try {
    const r = await stt.listen(opts);
    return { text: (r.text || '').trim() || last.trim(), audioBlob: r.audioBlob };
  } catch {
    return { text: last.trim() };
  }
}

/** Ask the recogniser to finish now (keeping what it heard), else abort the turn. */
export function stopListeningNow(ctrl: AbortController | null) {
  if (typeof S.stopListening === 'function') {
    try {
      S.stopListening();
      return;
    } catch {
      /* fall through */
    }
  }
  ctrl?.abort();
}

