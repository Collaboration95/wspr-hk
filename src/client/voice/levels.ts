// Global audio level (0..1) and listening-state subscriptions shared across real mic and virtual mic simulator.

const levelSubs = new Set<(level: number) => void>();
const listeningSubs = new Set<(listening: boolean) => void>();
let currentLevel = 0;

/** Subscribe to live audio level (0..1) from either real mic or virtual mic simulator. Returns unsubscribe. */
export function onLevel(cb: (level: number) => void): () => void {
  levelSubs.add(cb);
  return () => {
    levelSubs.delete(cb);
  };
}

/** Alias of onLevel for backward compatibility with existing components. */
export const onMicLevel = onLevel;

/** Subscribe to listening state changes (true while capturing, false when stopped). Returns unsubscribe. */
export function onListeningChange(cb: (listening: boolean) => void): () => void {
  listeningSubs.add(cb);
  return () => {
    listeningSubs.delete(cb);
  };
}

export function getCurrentLevel(): number {
  return currentLevel;
}

export function emitLevel(level: number, perCall?: (level: number) => void): void {
  const clamped = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
  currentLevel = clamped;
  if (perCall) {
    try {
      perCall(clamped);
    } catch {
      /* ignore subscriber error */
    }
  }
  levelSubs.forEach((cb) => {
    try {
      cb(clamped);
    } catch {
      /* ignore subscriber error */
    }
  });
}

export function emitListening(active: boolean): void {
  listeningSubs.forEach((cb) => {
    try {
      cb(active);
    } catch {
      /* ignore subscriber error */
    }
  });
}

export interface LevelMeterHandle {
  stop(): void;
  getLevel(): number;
}

/**
 * Attach an AnalyserNode to any MediaStream and emit RMS levels (0..1) at ~20 fps.
 * Never routes audio to speakers (only connects source → analyser).
 */
export function attachLevelMeter(
  stream: MediaStream,
  onSample?: (level: number) => void,
  intervalMs = 50,
): LevelMeterHandle {
  let ac: AudioContext | null = null;
  let raf = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let latest = 0;
  let stopped = false;

  try {
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AC) {
      ac = new AC();
      if (ac.state === 'suspended') void ac.resume().catch(() => undefined);
      const analyser = ac.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.5;
      const source = ac.createMediaStreamSource(stream);
      source.connect(analyser);

      const buf = new Float32Array(analyser.fftSize);
      let lastEmit = 0;

      const sample = () => {
        if (stopped) return;
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const rms = Math.sqrt(sum / buf.length);
        // Scale conversational speech RMS into 0..1 cleanly.
        latest = Math.min(1, rms * 6);
        const now = Date.now();
        if (now - lastEmit >= intervalMs) {
          lastEmit = now;
          emitLevel(latest, onSample);
        }
      };

      const tick = () => {
        if (stopped) return;
        sample();
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      // Fallback interval when tab is throttled/headless (rAF may be paused).
      timer = setInterval(sample, Math.max(intervalMs, 60));
    }
  } catch {
    ac = null;
  }

  return {
    getLevel: () => latest,
    stop() {
      if (stopped) return;
      stopped = true;
      if (raf) cancelAnimationFrame(raf);
      if (timer) clearInterval(timer);
      latest = 0;
      emitLevel(0, onSample);
      if (ac) {
        void ac.close().catch(() => undefined);
        ac = null;
      }
    },
  };
}
