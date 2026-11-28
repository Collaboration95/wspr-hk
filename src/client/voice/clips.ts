// Cut a slice from a doctor's recorded audio (Blob or URL) using Web Audio decodeAudioData → WAV object URL.
import type { CutClipOptions, WordTiming } from './types';
import { encodeWav, mixToMono } from './wav';

const urlBufferCache = new Map<string, AudioBuffer>();
const blobBufferCache = new WeakMap<Blob, AudioBuffer>();
const MAX_URL_CACHE = 8;

async function decodeAudio(audioBlobOrUrl: Blob | string): Promise<AudioBuffer> {
  if (typeof audioBlobOrUrl === 'string') {
    const cached = urlBufferCache.get(audioBlobOrUrl);
    if (cached) return cached;
  } else {
    const cached = blobBufferCache.get(audioBlobOrUrl);
    if (cached) return cached;
  }

  let arrayBuf: ArrayBuffer;
  if (typeof audioBlobOrUrl === 'string') {
    const res = await fetch(audioBlobOrUrl);
    if (!res.ok) throw new Error(`cutClip: failed to fetch audio (${res.status})`);
    arrayBuf = await res.arrayBuffer();
  } else {
    arrayBuf = await audioBlobOrUrl.arrayBuffer();
  }

  const AC =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) throw new Error('cutClip: Web Audio API is unavailable');

  const ac = new AC();
  let decoded: AudioBuffer;
  try {
    decoded = await ac.decodeAudioData(arrayBuf.slice(0));
  } finally {
    void ac.close().catch(() => undefined);
  }

  if (typeof audioBlobOrUrl === 'string') {
    if (urlBufferCache.size >= MAX_URL_CACHE) {
      const oldestKey = urlBufferCache.keys().next().value;
      if (oldestKey !== undefined) urlBufferCache.delete(oldestKey);
    }
    urlBufferCache.set(audioBlobOrUrl, decoded);
  } else {
    blobBufferCache.set(audioBlobOrUrl, decoded);
  }

  return decoded;
}

/**
 * Slice `[startSec, endSec]` from an audio Blob or URL into a standalone WAV Blob object URL.
 * Caller should revoke the returned object URL with URL.revokeObjectURL() when no longer needed.
 */
export async function cutClip(
  audioBlobOrUrl: Blob | string,
  startSec: number,
  endSec: number,
  opts?: CutClipOptions,
): Promise<string> {
  const decoded = await decodeAudio(audioBlobOrUrl);
  const padSec = Math.max(0, (opts?.padMs ?? 0) / 1000);
  const clampedStart = Math.max(0, Math.min(decoded.duration, startSec - padSec));
  const clampedEnd = Math.max(clampedStart, Math.min(decoded.duration, endSec + padSec));

  const startSample = Math.floor(clampedStart * decoded.sampleRate);
  const endSample = Math.max(startSample + 1, Math.ceil(clampedEnd * decoded.sampleRate));
  const monoSlice = mixToMono(decoded, startSample, Math.min(decoded.length, endSample));
  const wavBlob = encodeWav(monoSlice, decoded.sampleRate);
  return URL.createObjectURL(wavBlob);
}

/**
 * Convenience helper: slice a clip from word-level timestamps by inclusive [startIdx, endIdx] word indices
 * (matches the `sourceSpan` word indices returned by the brain parser).
 */
export async function cutWordSpan(
  audioBlobOrUrl: Blob | string,
  words: WordTiming[],
  startIdx: number,
  endIdx: number,
  opts?: CutClipOptions,
): Promise<string | null> {
  if (!words.length) return null;
  const from = Math.max(0, Math.min(words.length - 1, Math.floor(startIdx)));
  const to = Math.max(from, Math.min(words.length - 1, Math.floor(endIdx)));
  const startSec = words[from]?.start;
  const endSec = words[to]?.end;
  if (typeof startSec !== 'number' || typeof endSec !== 'number' || endSec <= startSec) {
    return null;
  }
  return cutClip(audioBlobOrUrl, startSec, endSec, { padMs: 40, ...opts });
}
