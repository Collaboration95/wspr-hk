// One-at-a-time clip player for voice bubbles and clip chips.
// Plays a stretch [start, end] of a recording (the doctor's per-field clips are cut by word times).
// A clip with no src (mock data) runs a silent timer so the UI still animates.
import { useEffect, useRef, useState } from 'react';
import type { Clip } from '../../shared/types';

type Listener = () => void;

interface Active {
  key: string;
  progress: number; // 0..1
  stop(): void;
}

let active: Active | null = null;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());

export function stopAll() {
  active?.stop();
}

export function playClip(key: string, clip: Clip, rate = 1, onEnd?: () => void): void {
  active?.stop();
  const start = clip.start ?? 0;
  const len = Math.max(0.3, (clip.end ?? start + clip.duration) - start);
  let raf = 0;
  let done = false;
  let el: HTMLAudioElement | null = null;
  const t0 = performance.now();

  const me: Active = {
    key,
    progress: 0,
    stop() {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      if (el) {
        el.pause();
        el.src = '';
      }
      if (active === me) active = null;
      emit();
      onEnd?.();
    },
  };
  active = me;

  const tick = () => {
    if (done) return;
    const p = el && !el.paused && el.currentTime > 0 ? (el.currentTime - start) / len : ((performance.now() - t0) / 1000) * rate / len;
    me.progress = Math.max(0, Math.min(1, p));
    emit();
    if (me.progress >= 1) return me.stop();
    raf = requestAnimationFrame(tick);
  };

  if (clip.src) {
    const isSilent = typeof window !== 'undefined' && (window as unknown as { __SOLLU_SILENT__?: boolean }).__SOLLU_SILENT__ === true;
    el = new Audio(clip.src);
    if (isSilent) {
      el.muted = true;
      el.volume = 0;
    }
    el.playbackRate = rate;
    el.preservesPitch = true;
    const go = () => {
      if (done || !el) return;
      try {
        el.currentTime = start;
      } catch {
        /* not seekable yet */
      }
      el.play().catch(() => {
        // autoplay blocked or a bad src: fall back to the silent timer
        el = null;
      });
    };
    if (el.readyState >= 1) go();
    else el.addEventListener('loadedmetadata', go, { once: true });
    el.addEventListener('error', () => (el = null), { once: true });
    el.addEventListener('ended', () => me.stop(), { once: true });
  }
  raf = requestAnimationFrame(tick);
  emit();
}

/** Subscribe a component to one clip's playback state. */
export function usePlayback(key: string) {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  const mine = active?.key === key ? active : null;
  return { playing: !!mine, progress: mine?.progress ?? 0 };
}

/** Stable unique key per mounted player. */
export function usePlayerKey(prefix = 'p') {
  const ref = useRef<string>();
  if (!ref.current) ref.current = `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
  return ref.current;
}

export const fmtDur = (s: number) => {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};
