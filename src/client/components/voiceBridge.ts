// The UI's only door into the voice pipeline (owned by the voice agent, being rewritten in parallel).
// Every call is feature-checked: modules are loaded through import.meta.glob, so a missing file or
// export never breaks the build, and each path falls back to a local stand-in that behaves the same.
//
//  captureClip(id)  speaker box → "virtual mic": prefers voice/simulator.ts simulateSpeech(clipId, opts);
//                   otherwise plays public/demo/audio/<id>.* out loud and streams the cached transcript
//                   (public/demo/transcripts/<id>.json), else the built-in mock words.
//  captureMic()     the real mic: voice/stt.ts recordUntilStop()/stopListening()/abortListening().
import type { DemoLang, Lang, Utterance, Word } from '../../shared/types';
import { mockUtterance } from './demoData';

type AnyFn = (...a: never[]) => unknown;
type Mod = Record<string, unknown>;

const voiceMods = import.meta.glob('../voice/*.ts');
async function voiceFn<T extends AnyFn>(file: string, name: string): Promise<T | null> {
  const load = voiceMods[`../voice/${file}.ts`];
  if (!load) return null;
  try {
    const m = (await load()) as Mod;
    return typeof m[name] === 'function' ? (m[name] as T) : null;
  } catch {
    return null;
  }
}

export interface CaptureOpts {
  lang: Lang;
  /** The page's picker value ('auto' | 'ta' | 'kn'), forwarded for STT providers that take it. */
  demoLang?: DemoLang;
  onLevel?: (level: number) => void;
  /** Words heard so far (timings may be 0 for browser STT). */
  onWords?: (words: Word[]) => void;
  onError?: (message: string) => void;
}

export interface CaptureHandle {
  /** End now and keep what was heard. */
  stop(): void;
  /** Discard. `done` resolves null. */
  cancel(): void;
  done: Promise<Utterance | null>;
  /** The live mic stream, when the voice module exposes one. */
  stream?: MediaStream | null;
}

const splitWords = (text: string): Word[] =>
  text.split(/\s+/).filter(Boolean).map((t) => ({ text: t, start: 0, end: 0 }));

function normalize(r: unknown, fallback: Utterance | null, heard: Word[], ms: number): Utterance | null {
  if (!r || typeof r !== 'object') {
    if (heard.length) return { text: heard.map((w) => w.text).join(' '), words: heard, durationSec: ms / 1000, provider: 'simulated' };
    return fallback;
  }
  const o = r as Partial<Utterance> & { audioBlob?: Blob; transcript?: string };
  const text = o.text ?? o.transcript ?? fallback?.text ?? '';
  const words = o.words?.length ? o.words : fallback && fallback.text === text ? fallback.words : splitWords(text);
  const audioUrl = o.audioUrl ?? (o.audioBlob ? URL.createObjectURL(o.audioBlob) : undefined) ?? fallback?.audioUrl;
  const last = words[words.length - 1];
  return {
    text,
    words,
    audioUrl,
    durationSec: o.durationSec ?? (last?.end ? last.end + 0.3 : ms / 1000),
    provider: o.provider ?? 'simulated',
  };
}

// ---------------------------------------------------------------- demo clip (virtual mic)

async function cachedTranscript(id: string): Promise<Utterance | null> {
  try {
    const r = await fetch(`/demo/transcripts/${id}.json`);
    if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) {
      const j = (await r.json()) as Partial<Utterance>;
      if (j.text && Array.isArray(j.words) && j.words.length) {
        const last = j.words[j.words.length - 1];
        return { text: j.text, words: j.words, durationSec: j.durationSec ?? last.end + 0.4, provider: 'cached' };
      }
    }
  } catch {
    /* not there yet */
  }
  return mockUtterance(id);
}

async function findAudio(id: string): Promise<string | null> {
  for (const ext of ['mp3', 'wav', 'm4a', 'webm', 'ogg']) {
    const url = `/demo/audio/${id}.${ext}`;
    try {
      const r = await fetch(url, { method: 'HEAD' });
      if (r.ok && (r.headers.get('content-type') ?? '').startsWith('audio/')) return url;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

/** Local stand-in for voice/simulator.ts: plays the clip and streams its transcript on the clip's clock. */
function localSimulate(id: string, opts: CaptureOpts): CaptureHandle {
  let stopped: 'stop' | 'cancel' | null = null;
  let finish: (u: Utterance | null) => void = () => {};
  const done = new Promise<Utterance | null>((res) => (finish = res));
  let el: HTMLAudioElement | null = null;
  let raf = 0;
  let ctx: AudioContext | null = null;

  (async () => {
    const [utt, audio] = await Promise.all([cachedTranscript(id), findAudio(id)]);
    if (!utt) {
      opts.onError?.(`No transcript for ${id}`);
      return finish(null);
    }
    let read: (() => number) | null = null;
    if (audio) {
      el = new Audio(audio);
      try {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        ctx = new Ctx();
        const src = ctx.createMediaElementSource(el);
        const an = ctx.createAnalyser();
        an.fftSize = 512;
        src.connect(an);
        an.connect(ctx.destination);
        const buf = new Uint8Array(an.fftSize);
        read = () => {
          an.getByteTimeDomainData(buf);
          let s = 0;
          for (let i = 0; i < buf.length; i++) s += ((buf[i] - 128) / 128) ** 2;
          return Math.min(1, Math.sqrt(s / buf.length) * 4);
        };
      } catch {
        read = null;
      }
      // Skip long lead-in silence so the app reacts as soon as the judge presses play.
      const lead = utt.words[0]?.start ?? 0;
      if (lead > 1.5) {
        const a = el;
        await new Promise<void>((r) => {
          if (a.readyState >= 1) return r();
          a.addEventListener('loadedmetadata', () => r(), { once: true });
          setTimeout(r, 1500);
        });
        try {
          a.currentTime = lead - 0.6;
        } catch {
          /* plays from 0 */
        }
      }
      await el.play().catch(() => {
        el = null; // autoplay blocked or bad file: run on the timer instead
      });
    }
    const lead0 = utt.words[0]?.start ?? 0;
    const t0 = performance.now() - (lead0 > 1.5 ? (lead0 - 0.6) * 1000 : 0);
    const now = () => (el && !el.paused ? el.currentTime : (performance.now() - t0) / 1000);
    let shown = 0;
    const end = (kind: 'stop' | 'cancel' | 'ended') => {
      cancelAnimationFrame(raf);
      el?.pause();
      void ctx?.close().catch(() => {});
      if (kind === 'cancel') return finish(null);
      const words = kind === 'ended' ? utt.words : utt.words.slice(0, shown);
      finish({
        ...utt,
        words,
        text: words.map((w) => w.text).join(' '),
        audioUrl: audio ?? undefined,
        audioStart: lead0 > 1.5 ? lead0 - 0.6 : undefined,
        provider: utt.provider,
      });
    };
    const tick = () => {
      if (stopped) return end(stopped);
      const t = now();
      const n = utt.words.filter((w) => w.start <= t).length;
      if (n !== shown) {
        shown = n;
        opts.onWords?.(utt.words.slice(0, n));
      }
      const speaking = utt.words.some((w) => w.start <= t && t <= w.end + 0.05);
      opts.onLevel?.(read ? read() : speaking ? 0.45 + Math.random() * 0.5 : 0.06 + Math.random() * 0.05);
      if (t >= utt.durationSec || (el && el.ended)) return end('ended');
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  })();

  return {
    stop: () => void (stopped = stopped ?? 'stop'),
    cancel: () => void (stopped = 'cancel'),
    done,
  };
}

type SimulateFn = (clipId: string, opts: Record<string, unknown>) => unknown;

export function captureClip(id: string, opts: CaptureOpts): CaptureHandle {
  let inner: CaptureHandle | null = null;
  let pending: 'stop' | 'cancel' | null = null;
  let resolve: (u: Utterance | null) => void = () => {};
  const done = new Promise<Utterance | null>((r) => (resolve = r));
  const ac = new AbortController();

  (async () => {
    const sim = await voiceFn<SimulateFn>('simulator', 'simulateSpeech');
    if (sim) {
      const heard: Word[] = [];
      const t0 = performance.now();
      const onWords = (w: Word[] | Word) => {
        const list = Array.isArray(w) ? w : [...heard, w];
        heard.splice(0, heard.length, ...list);
        opts.onWords?.(list);
      };
      try {
        const ret = sim(id, {
          lang: opts.lang,
          language: opts.demoLang,
          signal: ac.signal,
          onLevel: opts.onLevel,
          onWords,
          onPartial: onWords,
          onWord: onWords,
          onInterim: (text: string) => opts.onWords?.(splitWords(text)),
        });
        const maybe = ret as { stop?: () => void; cancel?: () => void; done?: Promise<unknown>; then?: unknown };
        const result = typeof maybe?.then === 'function' ? await (ret as Promise<unknown>) : await (maybe?.done ?? Promise.resolve(ret));
        if (pending === 'cancel') return resolve(null);
        return resolve(normalize(result, await cachedTranscript(id), heard, performance.now() - t0));
      } catch (e) {
        if (pending === 'cancel') return resolve(null);
        if (pending === 'stop') return resolve(normalize(null, null, heard, performance.now() - t0));
        console.warn('[sollu] simulateSpeech failed, using the local player', e);
      }
    }
    inner = localSimulate(id, opts);
    if (pending === 'stop') inner.stop();
    if (pending === 'cancel') inner.cancel();
    resolve(await inner.done);
  })();

  return {
    stop() {
      pending = 'stop';
      inner?.stop();
      // The voice module's simulator ends on its own when the clip ends; abort means "stop early".
      ac.abort();
    },
    cancel() {
      pending = 'cancel';
      inner?.cancel();
      ac.abort();
    },
    done,
  };
}

// ---------------------------------------------------------------- real mic

type RecordFn = (o: Record<string, unknown>) => Promise<{ text: string; audioBlob?: Blob; words?: Word[] }>;

export async function micAvailable(): Promise<boolean> {
  const can = await voiceFn<() => boolean>('stt', 'canListen');
  try {
    return can ? can() : !!navigator.mediaDevices?.getUserMedia;
  } catch {
    return false;
  }
}

export function captureMic(opts: CaptureOpts): CaptureHandle {
  let ended: 'stop' | 'cancel' | null = null;
  let stopFn: (() => void) | null = null;
  let abortFn: (() => void) | null = null;
  let resolve: (u: Utterance | null) => void = () => {};
  const done = new Promise<Utterance | null>((r) => (resolve = r));

  (async () => {
    const [record, stop, abort] = await Promise.all([
      voiceFn<RecordFn>('stt', 'recordUntilStop'),
      voiceFn<() => void>('stt', 'stopListening'),
      voiceFn<() => void>('stt', 'abortListening'),
    ]);
    stopFn = stop;
    abortFn = abort;
    if (!record) {
      opts.onError?.('Mic not available yet');
      return resolve(null);
    }
    if (ended === 'cancel') return resolve(null);
    const t0 = performance.now();
    try {
      const p = record({
        lang: opts.lang,
        language: opts.demoLang,
        onInterim: (text: string) => opts.onWords?.(splitWords(text)),
        onMicLevel: opts.onLevel,
      });
      if (ended === 'stop') stop?.();
      const r = await p;
      if (ended === 'cancel') return resolve(null);
      resolve(normalize(r, null, [], performance.now() - t0));
    } catch (e) {
      if (ended !== 'cancel') opts.onError?.(e instanceof Error ? e.message : 'Mic error');
      resolve(null);
    }
  })();

  return {
    stop() {
      ended = 'stop';
      stopFn?.();
    },
    cancel() {
      ended = 'cancel';
      (abortFn ?? stopFn)?.();
    },
    done,
  };
}
