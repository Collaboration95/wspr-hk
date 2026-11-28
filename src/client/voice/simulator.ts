// Virtual mic simulator: plays /demo/audio/<clipId>.(m4a|wav|mp3) through an <audio> element,
// routes it via Web Audio (MediaElementSource → MediaStreamDestination, plus speakers when audible=true)
// into the exact same capture path as the real mic, then sends the recording to ElevenLabs Scribe
// (POST /api/stt). The words on screen are what Scribe heard, live. There is no cached transcript:
// if /api/stt fails (503 key not set, 429 demo budget reached, …) the result carries serverError and no text.
import { sttRequest } from './api';
import { createRecorder } from './recorder';
import type { DemoClipId, SimulateSpeechOptions, SimulationHandle, SimulationResult, SttLang } from './types';

export const DEMO_CLIPS = (['ta', 'hi', 'kn'] as const).flatMap(
  (l) => [`doctor-wrapup-${l}`, `patient-question-${l}`, `patient-reply-${l}`] as const,
);

const AUDIO_EXTENSIONS = ['m4a', 'wav', 'mp3'] as const;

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
 * as the real microphone. The live waveform follows the clip; the words arrive when Scribe returns.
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
    const sourceAudioUrl = await resolveDemoAudioUrl(clipId);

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
      transcribeOnStop: false, // sent below, after playback, so onTranscribing can fire first
    });

    await recorder.start();

    const cleanupAudio = () => {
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

        audioEl.onended = () => done();
        audioEl.onerror = () => done(new Error(`Failed to play demo audio: ${sourceAudioUrl}`));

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

    try {
      opts.onTranscribing?.();
    } catch {
      /* ignore callback error */
    }

    // Live ElevenLabs Scribe on the 16 kHz mono WAV recorded from the virtual mic.
    const remote = await sttRequest(rec.wavBlob, lang, opts.signal);
    if (aborted) throw new DOMException('Simulation aborted', 'AbortError');
    const finalResult: SimulationResult = remote.ok
      ? {
          ...rec,
          text: remote.data.text.trim(),
          words: remote.data.words,
          language: remote.data.language || lang,
          provider: remote.data.provider,
          durationSec: rec.durationSec || playbackDuration,
          clipId,
          sourceAudioUrl,
        }
      : { ...rec, clipId, sourceAudioUrl, serverError: remote.error };

    if (finalResult.words.length) {
      try {
        opts.onInterim?.(finalResult.text, finalResult.words);
      } catch {
        /* ignore */
      }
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
