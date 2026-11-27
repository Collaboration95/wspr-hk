// Text-to-speech. With a server TTS key (config.tts): POST /api/tts and play the audio.
// Otherwise (or on any server error): browser speechSynthesis, preferring a ta-IN voice, then en-IN, then default.
// speak() resolves when playback ends (or is stopped). It never rejects.
import type { Lang } from '../../shared/types';
import { useStore } from '../store';
import { ttsRemote } from './api';

const BCP47: Record<Lang, string> = { ta: 'ta-IN', en: 'en-IN', hi: 'hi-IN' };

let currentAudio: HTMLAudioElement | null = null;
let currentDone: (() => void) | null = null;
let generation = 0;

// Cache server audio per (lang, text): reminders repeat, and keyed TTS credits are scarce.
const cache = new Map<string, Blob>();

const speakingSubs = new Set<(speaking: boolean) => void>();
/** Fires true/false as speech starts/stops. Returns unsubscribe. */
export function onSpeakingChange(cb: (speaking: boolean) => void): () => void {
  speakingSubs.add(cb);
  return () => speakingSubs.delete(cb);
}
const emitSpeaking = (s: boolean) => speakingSubs.forEach((cb) => cb(s));

export const isSpeaking = () => currentDone !== null;

/** Stop whatever is playing; the pending speak() resolves. */
export function stopSpeaking(): void {
  generation++;
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.src = '';
    currentAudio = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  const done = currentDone;
  currentDone = null;
  if (done) {
    done();
    emitSpeaking(false);
  }
}

export async function speak(text: string, lang: Lang = 'ta'): Promise<void> {
  text = text.trim();
  if (!text || typeof window === 'undefined') return;
  stopSpeaking();
  const my = generation;
  emitSpeaking(true);
  currentDone = () => undefined; // so stopSpeaking() during the fetch still reports "stopped"
  try {
    if (useStore.getState().config.tts) {
      const key = `${lang}|${text}`;
      let blob = cache.get(key) ?? null;
      if (!blob) {
        blob = await ttsRemote(text, lang);
        if (blob) cache.set(key, blob);
      }
      if (my !== generation) return; // stopped while fetching
      if (blob && (await playBlob(blob, my))) return;
      if (my !== generation) return;
    }
    await speakBrowser(text, lang, my);
  } finally {
    if (my === generation) {
      currentDone = null;
      emitSpeaking(false);
    }
  }
}

/** Play an audio blob (also handy for the doctor's recorded voice note). Resolves true when it played to the end. */
export function playBlob(blob: Blob, my = generation): Promise<boolean> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const a = new Audio(url);
    currentAudio = a;
    let settled = false;
    const end = (ok: boolean) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      if (currentAudio === a) currentAudio = null;
      resolve(ok);
    };
    currentDone = () => end(true);
    a.onended = () => end(true);
    a.onerror = () => end(false);
    a.play().catch(() => end(false)); // autoplay blocked or bad audio → caller falls back
    if (my !== generation) end(true);
  });
}

// ---------- browser speechSynthesis ----------

let voicesReady: Promise<SpeechSynthesisVoice[]> | null = null;
function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!('speechSynthesis' in window)) return Promise.resolve([]);
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  voicesReady ??= new Promise((resolve) => {
    const t = setTimeout(() => resolve(speechSynthesis.getVoices()), 1200);
    speechSynthesis.addEventListener(
      'voiceschanged',
      () => {
        clearTimeout(t);
        resolve(speechSynthesis.getVoices());
      },
      { once: true },
    );
  });
  return voicesReady.then((v) => {
    if (!v.length) voicesReady = null; // retry next time
    return v;
  });
}

const norm = (l: string) => l.replace('_', '-').toLowerCase();

/** Best voice for a language: exact (ta-IN), same language (ta-*), then en-IN, then any English, else default. */
export function pickVoice(voices: SpeechSynthesisVoice[], lang: Lang): SpeechSynthesisVoice | null {
  const want = norm(BCP47[lang]);
  const base = want.split('-')[0];
  const by = (pred: (v: SpeechSynthesisVoice) => boolean) => {
    const list = voices.filter(pred);
    return list.find((v) => /google|natural|neural|premium|enhanced/i.test(v.name)) ?? list[0];
  };
  return (
    by((v) => norm(v.lang) === want) ??
    by((v) => norm(v.lang).startsWith(`${base}-`) || norm(v.lang) === base) ??
    by((v) => norm(v.lang) === 'en-in') ??
    by((v) => norm(v.lang).startsWith('en')) ??
    null
  );
}

/** Which browser voice speak() would use for a language (for a status chip). */
export async function browserVoiceFor(lang: Lang): Promise<string | null> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const v = pickVoice(await loadVoices(), lang);
  return v ? `${v.name} (${v.lang})` : null;
}

/** Split long text into sentence-sized chunks: Chrome silently stops utterances after ~15 s. */
function chunks(text: string): string[] {
  const parts = text.match(/[^.!?।\n]+[.!?।]*\s*/g) ?? [text];
  const out: string[] = [];
  let cur = '';
  for (const p of parts) {
    if ((cur + p).length > 180 && cur) {
      out.push(cur.trim());
      cur = '';
    }
    cur += p;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

async function speakBrowser(text: string, lang: Lang, my: number): Promise<void> {
  if (!('speechSynthesis' in window)) return;
  const voice = pickVoice(await loadVoices(), lang);
  if (my !== generation) return;
  for (const part of chunks(text)) {
    if (my !== generation) return;
    await new Promise<void>((resolve) => {
      const u = new SpeechSynthesisUtterance(part);
      u.lang = voice?.lang ?? BCP47[lang];
      if (voice) u.voice = voice;
      u.rate = lang === 'ta' ? 0.9 : 0.95;
      let settled = false;
      const end = () => {
        if (settled) return;
        settled = true;
        clearTimeout(guard);
        resolve();
      };
      // Some engines never fire onend; cap each chunk by length.
      const guard = setTimeout(end, 3000 + part.length * 110);
      u.onend = end;
      u.onerror = end;
      currentDone = end;
      speechSynthesis.speak(u);
      if (speechSynthesis.paused) speechSynthesis.resume();
    });
  }
}
