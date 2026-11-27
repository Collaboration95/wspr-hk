// Voice-note player (▶, waveform with scrub dot, duration, 0.75× slow chip, transcript under it)
// and the compact lavender clip chip used for the doctor's per-field clips.
import { useState } from 'react';
import type { Clip } from '../../shared/types';
import { fmtDur, playClip, stopAll, usePlayback, usePlayerKey } from './audio';
import { Waveform, seedOf } from './Waveform';

export function PlayIcon({ playing, size = 10 }: { playing: boolean; size?: number }) {
  return playing ? (
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden>
      <rect x="1.5" y="1" width="2.6" height="8" rx="0.8" fill="currentColor" />
      <rect x="5.9" y="1" width="2.6" height="8" rx="0.8" fill="currentColor" />
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden style={{ marginLeft: size * 0.15 }}>
      <path d="M2 1.2 L9 5 L2 8.8 Z" fill="currentColor" strokeLinejoin="round" />
    </svg>
  );
}

function useToggle(clip: Clip, rate: number) {
  const key = usePlayerKey('vb');
  const { playing, progress } = usePlayback(key);
  const toggle = () => (playing ? stopAll() : playClip(key, clip, rate));
  return { playing, progress, toggle, key };
}

export function VoiceBubble({
  clip,
  transcript,
  me = false,
  time,
  bars = 30,
  seedKey = 'v',
  slowChip = true,
  quoteTranscript = false,
  testId,
}: {
  clip: Clip;
  transcript?: string;
  me?: boolean;
  time?: string;
  bars?: number;
  seedKey?: string;
  slowChip?: boolean;
  quoteTranscript?: boolean;
  testId?: string;
}) {
  const [slow, setSlow] = useState(false);
  const rate = slow ? 0.75 : 1;
  const { playing, progress, toggle, key } = useToggle(clip, rate);
  const shown = playing ? clip.duration * progress : clip.duration;
  return (
    <div data-testid={testId} className={`bub anim-rise ${me ? 'me' : ''}`} style={{ width: me ? '80%' : '88%' }}>
      <div className="flex items-center gap-[7px]">
        <button className="playbtn h-[30px] w-[30px]" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
          <PlayIcon playing={playing} />
        </button>
        <div className="min-w-0 flex-1">
          <Waveform bars={bars} seed={seedOf(seedKey)} progress={me && !playing ? 1 : progress} onSeek={() => playClip(key, clip, rate)} />
          <div className="mono mt-px flex justify-between text-[9.5px] text-muted">
            <span>{fmtDur(shown)}</span>
            {slowChip ? (
              <button className={`slow ${slow ? 'on' : ''}`} onClick={() => setSlow((s) => !s)} aria-pressed={slow}>
                0.75×
              </button>
            ) : (
              time && <span>{time}</span>
            )}
          </div>
        </div>
      </div>
      {transcript && (
        <div className={me ? 'mt-1 text-[12.5px]' : 'mt-1 text-[11.5px] text-muted'}>
          {quoteTranscript || !me ? `"${transcript}"` : transcript}
        </div>
      )}
      {time && slowChip && <span className="ts">{time}</span>}
    </div>
  );
}

/** Lavender doctor clip: ▶ only (compact), or ▶ + bars + duration (+ optional slow chip). */
export function ClipChip({
  clip,
  compact = false,
  bars = 16,
  width = 96,
  label,
  slowChip = false,
  seedKey = 'c',
  className = '',
  testId,
}: {
  clip: Clip;
  compact?: boolean;
  bars?: number;
  width?: number;
  label?: string;
  slowChip?: boolean;
  seedKey?: string;
  className?: string;
  testId?: string;
}) {
  const [slow, setSlow] = useState(false);
  const { playing, progress, toggle } = useToggle(clip, slow ? 0.75 : 1);
  if (compact)
    return (
      <button data-testid={testId} className={`clip ${className}`} style={{ padding: 3 }} onClick={toggle} aria-label={playing ? 'Pause clip' : 'Play clip'}>
        <span className="playbtn h-[22px] w-[22px]">
          <PlayIcon playing={playing} size={8} />
        </span>
      </button>
    );
  return (
    <span data-testid={testId} className={`clip ${className}`} style={label ? { padding: '3px 9px 3px 3px' } : undefined}>
      <button className="playbtn h-[22px] w-[22px]" onClick={toggle} aria-label={playing ? 'Pause clip' : 'Play clip'}>
        <PlayIcon playing={playing} size={8} />
      </button>
      {label ? (
        <span className="text-[11px] font-semibold text-voice-ink">{label}</span>
      ) : (
        <span style={{ width }}>
          <Waveform bars={bars} seed={seedOf(seedKey)} progress={progress} unplayed="#B9A6CF" />
        </span>
      )}
      {!label && !slowChip && <span className="mono text-[10px] text-voice-ink">{fmtDur(clip.duration)}</span>}
      {slowChip && (
        <button className={`slow ${slow ? 'on' : ''}`} onClick={() => setSlow((s) => !s)} aria-pressed={slow}>
          0.75×
        </button>
      )}
    </span>
  );
}
