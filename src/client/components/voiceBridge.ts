// The UI's only door into the voice pipeline (src/client/voice, owned by the voice agent).
//
//  captureClip(id)  "▶ Play the clip" → virtual mic: voice simulateSpeech() plays public/demo/audio/<id>.(m4a|mp3)
//                   through the same recorder/STT path as the mic (cached transcript without a key).
//                   If that fails, a local stand-in streams the cached transcript on its own clock
//                   (or, if even that file fails to load, the scripted line) so the demo never stalls.
//  captureMic()     the real mic: voice recordFromMic() (live level, interim text, final words + audio).
//
// Set window.__SOLLU_SILENT__ = true (automated tests) to keep demo clips off the speakers.
import type { DemoLang, Utterance, Word } from '../../shared/types';
import { recordFromMic, simulateSpeech } from '../voice';
import type { RecordingResult, SttLang } from '../voice';
import { scriptFor, scriptedUtterance } from './demoData';

const silent = () => !!(window as unknown as { __SOLLU_SILENT__?: boolean }).__SOLLU_SILENT__;
/** The switcher's language → the Scribe code sent as /api/stt?lang= (ta → tam, hi → hin, kn → kan). */
export const sttLang = (l: DemoLang): SttLang => (l === 'auto' ? 'auto' : scriptFor(l).sttLang);

export interface CaptureOpts {
  /** The page's picker value, used as the STT language hint. */
  lang: DemoLang;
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
}

const splitWords = (text: string): Word[] =>
  text.split(/\s+/).filter(Boolean).map((t) => ({ text: t, start: 0, end: 0 }));

/** Leading silence to skip when replaying a recording (some demo clips have a long lead-in). */
const leadIn = (words: Word[]) => (words[0] && words[0].start > 1.5 ? words[0].start - 0.6 : undefined);

function fromRecording(r: RecordingResult): Utterance {
  const words = r.words?.length ? r.words : splitWords(r.text);
  return { text: r.text, words, audioUrl: r.audioUrl, audioStart: leadIn(words), durationSec: r.durationSec, provider: r.provider };
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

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
  return scriptedUtterance(id);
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

/** Fallback when simulateSpeech fails: plays the clip and streams its transcript on the clip's clock. */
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
      el.muted = silent();
      try {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        ctx = new Ctx();
        const src = ctx.createMediaElementSource(el);
        const an = ctx.createAnalyser();
        an.fftSize = 512;
        src.connect(an);
        if (!silent()) an.connect(ctx.destination);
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


export function captureClip(id: string, opts: CaptureOpts): CaptureHandle {
  let inner: CaptureHandle | null = null;
  let pending: 'stop' | 'cancel' | null = null;
  let resolve: (u: Utterance | null) => void = () => {};
  const done = new Promise<Utterance | null>((r) => (resolve = r));
  let sim: ReturnType<typeof simulateSpeech> | null = null;

  (async () => {
    try {
      sim = simulateSpeech(id, {
        lang: sttLang(opts.lang),
        audible: !silent(),
        onLevel: opts.onLevel,
        onInterim: (text, words) => opts.onWords?.(words?.length ? words : splitWords(text)),
      });
      // Watchdog: if playback stalls, finalize (the simulator falls back to the cached transcript).
      const cached = await cachedTranscript(id);
      const dog = setTimeout(() => sim?.stop(), ((cached?.durationSec ?? 20) + 6) * 1000);
      try {
        return resolve(fromRecording(await sim));
      } finally {
        clearTimeout(dog);
      }
    } catch (e) {
      if (pending === 'cancel' || isAbort(e)) return resolve(null);
      console.warn('[sollu] simulateSpeech failed, using the local player', e);
    }
    inner = localSimulate(id, opts);
    if (pending === 'stop') inner.stop();
    resolve(await inner.done);
  })();

  return {
    stop() {
      pending = 'stop';
      sim?.stop();
      inner?.stop();
    },
    cancel() {
      pending = 'cancel';
      sim?.abort();
      inner?.cancel();
    },
    done,
  };
}

// ---------------------------------------------------------------- real mic

export function captureMic(opts: CaptureOpts): CaptureHandle {
  let ended: 'stop' | 'cancel' | null = null;
  let release: () => void = () => {};
  const released = new Promise<void>((r) => (release = r));
  const rec = recordFromMic({
    lang: sttLang(opts.lang),
    // Browser speech recognition (the no-key fallback) in the same language: ta-IN / hi-IN / kn-IN.
    recognitionLang: opts.lang === 'auto' ? undefined : `${scriptFor(opts.lang).lang}-IN`,
    onLevel: opts.onLevel,
    onInterim: (text) => opts.onWords?.(splitWords(text)),
  });
  const done = (async (): Promise<Utterance | null> => {
    try {
      await rec.start();
    } catch (e) {
      opts.onError?.(e instanceof Error ? e.message : 'Mic not available');
      return null;
    }
    await released; // until the UI calls stop() or cancel()
    if (ended === 'cancel') return null;
    try {
      const r = await rec.stop();
      if (!r.text.trim()) {
        opts.onError?.('Nothing heard · try again');
        return null;
      }
      return fromRecording(r);
    } catch (e) {
      opts.onError?.(e instanceof Error ? e.message : 'Could not transcribe');
      return null;
    }
  })();
  return {
    stop() {
      ended = ended ?? 'stop';
      release();
    },
    cancel() {
      ended = 'cancel';
      try {
        rec.abort();
      } catch {
        /* already stopped */
      }
      release();
    },
    done,
  };
}
