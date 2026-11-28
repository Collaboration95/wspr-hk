// Audio decoding, mono downmix, 16 kHz resampling, and 16-bit PCM WAV encoding.

export const TARGET_SAMPLE_RATE = 16_000;

/** Mix an AudioBuffer with 1+ channels down to a single mono Float32Array. */
export function mixToMono(buffer: AudioBuffer, startSample = 0, endSample = buffer.length): Float32Array {
  const from = Math.max(0, Math.min(buffer.length, Math.floor(startSample)));
  const to = Math.max(from, Math.min(buffer.length, Math.floor(endSample)));
  const length = to - from;
  const out = new Float32Array(length);
  const channels = buffer.numberOfChannels;
  if (length === 0 || channels === 0) return out;
  if (channels === 1) {
    out.set(buffer.getChannelData(0).subarray(from, to));
    return out;
  }
  const scale = 1 / channels;
  for (let ch = 0; ch < channels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      out[i] += data[from + i] * scale;
    }
  }
  return out;
}

/** Concatenate an array of Float32Array chunks into one contiguous buffer. */
export function concatFloat32(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/** Linear-interpolation resampler for fallback PCM capture paths. */
export function resampleLinear(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || samples.length === 0) return samples;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = samples[idx] ?? 0;
    const b = samples[Math.min(samples.length - 1, idx + 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/** Decode any browser-supported audio Blob (webm/opus, mp4, m4a, wav, mp3) to 16 kHz mono 16-bit PCM WAV. */
export async function toWav16k(blob: Blob): Promise<Blob> {
  const AC =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const ac = new AC();
  let decoded: AudioBuffer;
  try {
    decoded = await ac.decodeAudioData(await blob.arrayBuffer());
  } finally {
    void ac.close().catch(() => undefined);
  }
  return audioBufferToWav16k(decoded);
}

/** Resample an already-decoded AudioBuffer to 16 kHz mono 16-bit PCM WAV. */
export async function audioBufferToWav16k(decoded: AudioBuffer): Promise<Blob> {
  const rate = TARGET_SAMPLE_RATE;
  const length = Math.max(1, Math.ceil(decoded.duration * rate));
  if (typeof OfflineAudioContext !== 'undefined') {
    const off = new OfflineAudioContext(1, length, rate);
    const src = off.createBufferSource();
    src.buffer = decoded; // multi-channel input is down-mixed to the 1-channel destination
    src.connect(off.destination);
    src.start();
    const out = await off.startRendering();
    return encodeWav(out.getChannelData(0), rate);
  }
  const mono = mixToMono(decoded);
  return encodeWav(resampleLinear(mono, decoded.sampleRate, rate), rate);
}

/** Encode mono float samples (-1..1) into a 16-bit PCM WAV Blob. */
export function encodeWav(samples: Float32Array, rate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  w(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/** Estimate duration in seconds for a 16 kHz mono 16-bit PCM WAV Blob. */
export function wav16kDurationSec(wavBlob: Blob): number {
  const dataBytes = Math.max(0, wavBlob.size - 44);
  return dataBytes / (TARGET_SAMPLE_RATE * 2);
}
