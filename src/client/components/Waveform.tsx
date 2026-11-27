// Waveforms, drawn as SVG bars exactly like docs/design/screens.html:
// - <Waveform>: a recording's static bars, played = ink, unplayed = line colour, scrub dot = voice-ink.
// - <LiveWaveform>: lavender bars driven by a 0..1 level (callback or MediaStream); flatten to dots when idle.
import { useEffect, useRef, useState } from 'react';

function rng(seed: number) {
  let s = seed * 9301 + 49297;
  return () => (s = (s * 9301 + 49297) % 233280) / 233280;
}
/** Deterministic envelope-shaped bar heights (0..1), same generator as the design board. */
export function barHeights(n: number, seed: number): number[] {
  const r = rng(seed);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const e = Math.sin((Math.PI * (i + 0.5)) / n) * 0.55 + 0.45;
    out.push(Math.max(0.16, Math.min(1, e * (0.35 + r() * 0.75))));
  }
  return out;
}

export const seedOf = (s: string) => {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 997;
  return h + 1;
};

export function Waveform({
  bars = 24,
  seed = 1,
  progress = 0,
  height = 22,
  dot = true,
  onSeek,
  className = '',
  unplayed = '#C9BBA6',
}: {
  bars?: number;
  seed?: number;
  progress?: number;
  height?: number;
  dot?: boolean;
  onSeek?: (p: number) => void;
  className?: string;
  unplayed?: string;
}) {
  const bw = 2.4;
  const g = 1.8;
  const W = bars * (bw + g);
  const H = height;
  const hs = barHeights(bars, seed);
  const cut = progress * bars;
  const dx = Math.max(3, Math.min(W - 3, cut * (bw + g)));
  return (
    <svg
      width="100%"
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className={`block ${onSeek ? 'cursor-pointer' : ''} ${className}`}
      onClick={
        onSeek
          ? (e) => {
              const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
              onSeek(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
            }
          : undefined
      }
    >
      {hs.map((x, i) => {
        const b = x * (H - 6);
        return <rect key={i} x={i * (bw + g)} y={(H - b) / 2} width={bw} height={b} rx={1.2} fill={i < cut ? '#211A16' : unplayed} />;
      })}
      {dot && <circle cx={dx} cy={H / 2} r={3.4} fill="#6E4A9E" />}
    </svg>
  );
}

/** Reads a MediaStream's loudness as 0..1. */
function streamLevel(stream: MediaStream): { read: () => number; close: () => void } {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 512;
  src.connect(an);
  const buf = new Uint8Array(an.fftSize);
  return {
    read() {
      an.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      return Math.min(1, Math.sqrt(sum / buf.length) * 4);
    },
    close: () => void ctx.close().catch(() => {}),
  };
}

export function LiveWaveform({
  bars = 26,
  level,
  stream,
  active = true,
  height = 24,
  barWidth = 3,
  gap = 2.4,
  color = '#6E4A9E',
  seed = 4,
}: {
  bars?: number;
  /** Polled every frame; return 0..1. */
  level?: () => number;
  stream?: MediaStream | null;
  /** false → bars flatten to dots (processing / idle). */
  active?: boolean;
  height?: number;
  barWidth?: number;
  gap?: number;
  color?: string;
  seed?: number;
}) {
  const [hist, setHist] = useState<number[]>(() => barHeights(bars, seed).map((h) => h * 0.25));
  const levelRef = useRef(level);
  levelRef.current = level;

  useEffect(() => {
    if (!active) return;
    const meter = stream ? streamLevel(stream) : null;
    const shape = barHeights(bars, seed);
    let raf = 0;
    let last = 0;
    let t = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < 60) return; // ~16 fps is plenty and calm
      last = now;
      t++;
      const l = meter ? meter.read() : levelRef.current ? levelRef.current() : 0.35 + 0.25 * Math.sin(t / 3);
      setHist((h) => {
        const next = h.slice(1);
        next.push(Math.max(0.08, Math.min(1, l * (0.6 + shape[t % bars] * 0.7))));
        return next;
      });
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      meter?.close();
    };
  }, [active, stream, bars, seed]);

  const W = bars * (barWidth + gap);
  const H = height;
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block">
      {hist.map((x, i) => {
        const b = active ? Math.max(3, x * H) : 3;
        return (
          <rect
            key={i}
            x={i * (barWidth + gap)}
            y={(H - b) / 2}
            width={barWidth}
            height={b}
            rx={barWidth / 2}
            fill={color}
            opacity={active ? 0.45 + x * 0.55 : 0.5}
            style={{ transition: 'height 90ms linear, y 90ms linear' }}
          />
        );
      })}
    </svg>
  );
}
