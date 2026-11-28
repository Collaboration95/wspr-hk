// The UI's only door into the voice pipeline (src/client/voice). Speech-to-text is ElevenLabs Scribe, live,
// for both paths; there is no cached transcript and no browser speech recognition.
//
//  captureClip(id)  "▶ Play the clip" → virtual mic: simulateSpeech() plays public/demo/audio/<id>.(m4a|mp3)
//                   through the same recorder as the mic, then Scribe transcribes what played. While it plays the
//                   waveform moves; the words appear when Scribe returns.
//  captureMic()     the real mic: recordFromMic() (live level, then Scribe's words + the audio).
//
// A failed /api/stt ends the capture with null and onError(line): "ElevenLabs key not set",
// "Demo budget reached", or "Couldn't hear that · try again".
// Set window.__SOLLU_SILENT__ = true (automated tests) to keep demo clips off the speakers.
import type { DemoLang, Utterance, Word } from '../../shared/types';
import { recordFromMic, simulateSpeech } from '../voice';
import type { RecordingResult, ServerSttError, SttLang } from '../voice';
import { scriptFor } from './demoData';

const silent = () => !!(window as unknown as { __SOLLU_SILENT__?: boolean }).__SOLLU_SILENT__;
/** The switcher's language → the Scribe code sent as /api/stt?lang= (ta → tam, hi → hin, kn → kan). */
export const sttLang = (l: DemoLang): SttLang => (l === 'auto' ? 'auto' : scriptFor(l).sttLang);

export interface CaptureOpts {
  /** The page's picker value, used as the STT language hint. */
  lang: DemoLang;
  onLevel?: (level: number) => void;
  /** Scribe's words, once they arrive. */
  onWords?: (words: Word[]) => void;
  /** The audio is done and on its way to Scribe. */
  onTranscribing?: () => void;
  onError?: (message: string) => void;
}

export interface CaptureHandle {
  /** End now and transcribe what was heard. */
  stop(): void;
  /** Discard. `done` resolves null. */
  cancel(): void;
  done: Promise<Utterance | null>;
}

/** The line the UI shows when /api/stt fails. */
export function sttErrorText(e: ServerSttError): string {
  if (e.keyNotSet) return 'ElevenLabs key not set';
  if (e.budgetReached) return 'Demo budget reached';
  if (e.rateLimited) return 'Too many tries · wait a minute';
  return 'Couldn’t hear that · try again';
}

/** Leading silence to skip when replaying a recording. */
const leadIn = (words: Word[]) => (words[0] && words[0].start > 1.5 ? words[0].start - 0.6 : undefined);

/** A recording → an utterance, or null (with onError) when Scribe failed or heard nothing. */
function toUtterance(r: RecordingResult, opts: CaptureOpts): Utterance | null {
  if (r.serverError) {
    opts.onError?.(sttErrorText(r.serverError));
    return null;
  }
  if (!r.text.trim()) {
    opts.onError?.('Nothing heard · try again');
    return null;
  }
  return { text: r.text, words: r.words, audioUrl: r.audioUrl, audioStart: leadIn(r.words), durationSec: r.durationSec, provider: r.provider };
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

// ---------------------------------------------------------------- demo clip (virtual mic)

/** Longest a demo clip may play before it is cut and transcribed (the clips are under 30 s). */
const CLIP_WATCHDOG_MS = 60_000;

export function captureClip(id: string, opts: CaptureOpts): CaptureHandle {
  let cancelled = false;
  const sim = simulateSpeech(id, {
    lang: sttLang(opts.lang),
    audible: !silent(),
    onLevel: opts.onLevel,
    onTranscribing: () => {
      opts.onLevel?.(0);
      opts.onTranscribing?.();
    },
    onInterim: (_text, words) => words?.length && opts.onWords?.(words),
  });
  const dog = setTimeout(() => sim.stop(), CLIP_WATCHDOG_MS);
  const done = (async (): Promise<Utterance | null> => {
    try {
      const r = await sim;
      return cancelled ? null : toUtterance(r, opts);
    } catch (e) {
      if (cancelled || isAbort(e)) return null;
      console.warn('[sollu] demo clip failed', e);
      opts.onError?.('Couldn’t play the clip · try again');
      return null;
    } finally {
      clearTimeout(dog);
    }
  })();
  return {
    stop: () => sim.stop(),
    cancel() {
      cancelled = true;
      sim.abort();
    },
    done,
  };
}

// ---------------------------------------------------------------- real mic

export function captureMic(opts: CaptureOpts): CaptureHandle {
  let ended: 'stop' | 'cancel' | null = null;
  let release: () => void = () => {};
  const released = new Promise<void>((r) => (release = r));
  const rec = recordFromMic({ lang: sttLang(opts.lang), onLevel: opts.onLevel });
  const done = (async (): Promise<Utterance | null> => {
    try {
      await rec.start();
    } catch (e) {
      opts.onError?.(e instanceof Error ? e.message : 'Mic not available');
      return null;
    }
    await released; // until the UI calls stop() or cancel()
    if (ended === 'cancel') return null;
    opts.onLevel?.(0);
    opts.onTranscribing?.();
    try {
      const r = await rec.stop();
      if (ended !== 'stop') return null; // cancelled while Scribe was working
      if (r.words.length) opts.onWords?.(r.words);
      return toUtterance(r, opts);
    } catch (e) {
      opts.onError?.(e instanceof Error ? e.message : 'Couldn’t hear that · try again');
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
