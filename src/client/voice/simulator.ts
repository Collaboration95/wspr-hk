// Virtual mic simulator: plays /demo/audio/<clipId>.(m4a|wav|mp3) through an <audio> element,
// routes it via Web Audio (MediaElementSource → MediaStreamDestination, plus speakers when audible=true)
// into the exact same capture/STT path as the real mic.
// When live STT fails or is refused (501 key not set, 429 demo budget reached, etc.), falls back cleanly
// to /demo/transcripts/<clipId>.json and streams words on their real timings while audio plays.
import { sttRequest } from './api';
import { createRecorder } from './recorder';
import type {
  DemoClipId,
  ServerSttError,
  SimulateSpeechOptions,
  SimulationHandle,
  SimulationResult,
  SttLang,
  WordTiming,
} from './types';

export const DEMO_CLIPS = (['ta', 'hi', 'kn'] as const).flatMap(
  (l) => [`doctor-wrapup-${l}`, `patient-question-${l}`, `patient-reply-${l}`] as const,
);

const AUDIO_EXTENSIONS = ['m4a', 'wav', 'mp3'] as const;

interface CachedTranscriptJson {
  text: string;
  words: WordTiming[];
  language?: string;
  provider?: string;
}

function inferLang(clipId: string, explicit?: SttLang): SttLang {
  if (explicit) return explicit;
  if (clipId.endsWith('-kn')) return 'kan';
  if (clipId.endsWith('-hi')) return 'hin';
  if (clipId.endsWith('-ta')) return 'tam';
  if (clipId.endsWith('-en')) return 'eng';
  return 'tam';
}

/** Probe /demo/audio/<clipId>.(m4a|wav|mp3), rejecting Vite SPA HTML fallback responses. */
async function resolveDemoAudioUrl(clipId: string): Promise<string> {
  const safeId = encodeURIComponent(clipId);
  for (const ext of AUDIO_EXTENSIONS) {
    const url = `/demo/audio/${safeId}.${ext}`;
    try {
      const res = await fetch(url, { method: 'HEAD' });
      const ct = (res.headers.get('content-type') ?? '').toLowerCase();
      if (res.ok && !ct.includes('text/html')) {
        return url;
      }
    } catch {
      /* try next extension */
    }
  }
  // Fallback default path so any error message points to a clear URL.
  return `/demo/audio/${safeId}.wav`;
}

/** Load /demo/transcripts/<clipId>.json if present. */
async function loadCachedTranscript(clipId: string): Promise<CachedTranscriptJson | null> {
  const url = `/demo/transcripts/${encodeURIComponent(clipId)}.json`;
  try {
    const res = await fetch(url);
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!res.ok || ct.includes('text/html')) return null;
    const j = (await res.json()) as Partial<CachedTranscriptJson>;
    if (typeof j.text !== 'string') return null;
    const words: WordTiming[] = Array.isArray(j.words)
      ? j.words
          .filter((w): w is WordTiming => !!w && typeof w.text === 'string' && w.text.trim().length > 0)
          .map((w) => ({
            text: w.text.trim(),
            start: typeof w.start === 'number' && Number.isFinite(w.start) ? w.start : 0,
            end: typeof w.end === 'number' && Number.isFinite(w.end) ? w.end : 0,
          }))
      : [];
    return {
      text: j.text.trim(),
      words,
      language: typeof j.language === 'string' ? j.language : undefined,
      provider: typeof j.provider === 'string' ? j.provider : 'cache',
    };
  } catch {
    return null;
  }
}

let activeSim: { stop: () => void; abort: () => void } | null = null;

export function isSimulating(): boolean {
  return activeSim !== null;
}

export function stopSimulation(): void {
  activeSim?.stop();
}

/**
 * Simulate a doctor or patient speaking using a recorded demo clip.
 * Plays `/demo/audio/<clipId>.(m4a|wav|mp3)` through Web Audio into the same recorder + STT pipeline
 * as the real microphone, streaming word-level interim text on real timings while playing.
 */
export function simulateSpeech(
  clipId: DemoClipId,
  opts: SimulateSpeechOptions = {},
): SimulationHandle {
  // Only one active simulation at a time; abort any previous run cleanly.
  if (activeSim) activeSim.abort();

  // Automated tests set window.__SOLLU_SILENT__ = true so nothing reaches the speakers.
  const silent = typeof window !== 'undefined' && (window as unknown as { __SOLLU_SILENT__?: boolean }).__SOLLU_SILENT__ === true;
  const audible = silent ? false : (opts.audible ?? true);
  const lang = inferLang(clipId, opts.lang);
  const playbackRate = opts.playbackRate ?? 1;

  let stopRequested = false;
  let aborted = false;
  let triggerStop: (() => void) | null = null;
  let triggerAbort: (() => void) | null = null;

  const ctrl = {
    stop() {
      stopRequested = true;
      triggerStop?.();
    },
    abort() {
      aborted = true;
      triggerAbort?.();
    },
  };
  activeSim = ctrl;

  const onExternalAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const promise = (async (): Promise<SimulationResult> => {
    const [sourceAudioUrl, cached] = await Promise.all([
      resolveDemoAudioUrl(clipId),
      loadCachedTranscript(clipId),
    ]);

    if (aborted) throw new DOMException('Simulation aborted', 'AbortError');

    const audioEl = new Audio();
    audioEl.crossOrigin = 'anonymous';
    audioEl.preload = 'auto';
    audioEl.src = sourceAudioUrl;
    audioEl.playbackRate = playbackRate;

    // Route <audio> through Web Audio: MediaElementSource → MediaStreamDestination (+ speakers when audible).
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) throw new Error('Web Audio API is required for virtual mic simulation');

    const ac = new AC();
    if (ac.state === 'suspended') {
      await ac.resume().catch(() => undefined);
    }

    const mediaSource = ac.createMediaElementSource(audioEl);
    const streamDest = ac.createMediaStreamDestination();
    mediaSource.connect(streamDest);
    if (audible) {
      mediaSource.connect(ac.destination);
    }

    // Feed the virtual MediaStream into the exact same capture pipeline as the real mic.
    const recorder = createRecorder({
      stream: streamDest.stream,
      lang,
      onLevel: opts.onLevel,
      browserRecognition: false,
      transcribeOnStop: false, // simulator handles live STT + cached fallback explicitly
    });

    await recorder.start();

    let wordTimer: ReturnType<typeof setInterval> | null = null;
    let lastWordCount = 0;

    const emitTimedWords = () => {
      if (!cached || !cached.words.length || aborted) return;
      const nowSec = audioEl.currentTime;
      const visible: WordTiming[] = [];
      for (const w of cached.words) {
        if (w.start <= nowSec + 0.02) visible.push(w);
        else break;
      }
      if (visible.length > lastWordCount) {
        lastWordCount = visible.length;
        try {
          opts.onInterim?.(
            visible.map((w) => w.text).join(' '),
            visible,
          );
        } catch {
          /* ignore */
        }
      }
    };

    const cleanupAudio = () => {
      if (wordTimer) {
        clearInterval(wordTimer);
        wordTimer = null;
      }
      audioEl.pause();
      audioEl.onended = null;
      audioEl.onerror = null;
      audioEl.src = '';
      void ac.close().catch(() => undefined);
      opts.signal?.removeEventListener('abort', onExternalAbort);
      if (activeSim === ctrl) activeSim = null;
    };

    try {
      // Wait for playback to complete (or stop/abort).
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const done = (err?: unknown) => {
          if (settled) return;
          settled = true;
          triggerStop = null;
          triggerAbort = null;
          if (err) reject(err);
          else resolve();
        };

        triggerStop = () => done();
        triggerAbort = () => done(new DOMException('Simulation aborted', 'AbortError'));

        if (aborted) return done(new DOMException('Simulation aborted', 'AbortError'));
        if (stopRequested) return done();

        audioEl.onended = () => {
          emitTimedWords();
          done();
        };
        audioEl.onerror = () => done(new Error(`Failed to play demo audio: ${sourceAudioUrl}`));

        if (cached?.words.length) {
          wordTimer = setInterval(emitTimedWords, 60);
        }

        audioEl.play().catch((err) => done(err));
      });
    } catch (err) {
      recorder.abort();
      cleanupAudio();
      throw err;
    }

    const playbackDuration = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;
    const rec = await recorder.stop();
    cleanupAudio();

    if (aborted) throw new DOMException('Simulation aborted', 'AbortError');

    let serverError: ServerSttError | undefined;
    let finalResult: SimulationResult | null = null;

    // 1. Try live server STT on the recorded 16 kHz mono WAV from the virtual mic.
    if (!opts.forceCache && rec.wavBlob.size > 100) {
      const remote = await sttRequest(rec.wavBlob, lang);
      if (remote.ok && remote.data.text.trim().length > 0) {
        finalResult = {
          text: remote.data.text.trim(),
          words: remote.data.words,
          language: remote.data.language || lang,
          provider: remote.data.provider,
          wavBlob: rec.wavBlob,
          audioBlob: rec.wavBlob,
          audioUrl: rec.audioUrl,
          durationSec: rec.durationSec || playbackDuration,
          clipId,
          usedCache: false,
          sourceAudioUrl,
        };
      } else if (!remote.ok) {
        serverError = remote.error;
      }
    }

    // 2. Fallback to cached transcript with exact word timings.
    if (!finalResult && cached) {
      // Ensure final interim text includes all words if playback ended slightly early.
      if (cached.words.length > lastWordCount) {
        try {
          opts.onInterim?.(cached.text, cached.words);
        } catch {
          /* ignore */
        }
      }
      // Fetch original clip Blob so cutClip(result.audioBlob, w.start, w.end) aligns 1:1 with cached timings.
      let sourceBlob: Blob = rec.wavBlob;
      let clipUrl: string = sourceAudioUrl;
      try {
        const res = await fetch(sourceAudioUrl);
        if (res.ok) {
          sourceBlob = await res.blob();
          clipUrl = URL.createObjectURL(sourceBlob);
        }
      } catch {
        clipUrl = rec.audioUrl;
      }

      const cachedProvider =
        cached.provider === 'elevenlabs-cached' || cached.provider === 'cache'
          ? cached.provider
          : 'elevenlabs-cached';

      finalResult = {
        text: cached.text,
        words: cached.words,
        language: cached.language ?? lang,
        provider: cachedProvider,
        wavBlob: rec.wavBlob,
        audioBlob: sourceBlob,
        audioUrl: clipUrl,
        durationSec: playbackDuration || rec.durationSec,
        clipId,
        usedCache: true,
        sourceAudioUrl,
        serverError,
      };
    }

    // 3. Last resort when neither live STT nor cached JSON is available.
    if (!finalResult) {
      finalResult = {
        ...rec,
        clipId,
        usedCache: false,
        sourceAudioUrl,
        serverError,
      };
    }

    try {
      opts.onFinal?.(finalResult);
    } catch {
      /* ignore callback error */
    }

    return finalResult;
  })();

  return Object.assign(promise, {
    stop: () => ctrl.stop(),
    abort: () => ctrl.abort(),
  });
}
