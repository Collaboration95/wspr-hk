// Server-side text-to-speech. Order: Sarvam Bulbul (best Tamil) → OpenAI → ElevenLabs. Errors fall through.
// ElevenLabs is last on purpose: the free tier has very few TTS characters, so it is kept for STT.
import type { Lang } from '../../shared/types';
import { ProviderError, env, fetchOk } from '../env';
import { openaiTts } from './openai';

export type TtsProvider = 'sarvam' | 'openai' | 'elevenlabs';
export interface TtsResult { audio: Buffer; contentType: string; provider: TtsProvider }

const BCP47: Record<Lang, string> = { ta: 'ta-IN', en: 'en-IN', hi: 'hi-IN' };

/** https://docs.sarvam.ai/api-reference-docs/text-to-speech/convert → { audios: [base64 wav] } */
async function sarvam(text: string, lang: Lang, key: string): Promise<TtsResult> {
  const body: Record<string, unknown> = {
    text: text.slice(0, 2500),
    language_code: BCP47[lang],
    model: env('SARVAM_TTS_MODEL') ?? 'bulbul:v3',
  };
  const speaker = env('SARVAM_TTS_SPEAKER'); // must match the model; omitted → model default
  if (speaker) body.speaker = speaker;
  const res = await fetchOk('sarvam', 'https://api.sarvam.ai/text-to-speech', {
    method: 'POST',
    headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = (await res.json()) as { audios?: string[] };
  if (!j.audios?.length) throw new ProviderError('sarvam', 'no audio in response');
  return { audio: Buffer.concat(j.audios.map((a) => Buffer.from(a, 'base64'))), contentType: 'audio/wav', provider: 'sarvam' };
}

/** https://elevenlabs.io/docs/api-reference/text-to-speech/convert → mp3 bytes */
async function elevenlabs(text: string, _lang: Lang, key: string): Promise<TtsResult> {
  const voice = env('ELEVENLABS_VOICE_ID') ?? 'JBFqnCBsd6RMkjVDRZzb';
  const res = await fetchOk(
    'elevenlabs',
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`,
    {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: env('ELEVENLABS_TTS_MODEL') ?? 'eleven_multilingual_v2' }),
    },
  );
  return { audio: Buffer.from(await res.arrayBuffer()), contentType: 'audio/mpeg', provider: 'elevenlabs' };
}

async function openai(text: string, lang: Lang, key: string): Promise<TtsResult> {
  return { audio: await openaiTts(text, lang, key), contentType: 'audio/mpeg', provider: 'openai' };
}

const CHAIN: { name: TtsProvider; key: string; run: (text: string, lang: Lang, key: string) => Promise<TtsResult> }[] = [
  { name: 'sarvam', key: 'SARVAM_API_KEY', run: sarvam },
  { name: 'openai', key: 'OPENAI_API_KEY', run: openai },
  { name: 'elevenlabs', key: 'ELEVENLABS_API_KEY', run: elevenlabs },
];

/** First configured TTS provider, or null (→ browser speechSynthesis). */
export const ttsProvider = (): TtsProvider | null => CHAIN.find((p) => keyFor(p))?.name ?? null;

/** ELEVENLABS_TTS=off keeps the ElevenLabs key for STT only (free tier has few TTS characters). */
function keyFor(p: (typeof CHAIN)[number]): string | undefined {
  if (p.name === 'elevenlabs' && env('ELEVENLABS_TTS')?.toLowerCase() === 'off') return undefined;
  return env(p.key);
}

/** Returns null when no TTS key is set. Throws the last error when every configured provider failed. */
export async function synthesize(text: string, lang: Lang): Promise<TtsResult | null> {
  let last: unknown = null;
  let tried = false;
  for (const p of CHAIN) {
    const key = keyFor(p);
    if (!key) continue;
    tried = true;
    try {
      return await p.run(text, lang, key);
    } catch (e) {
      last = e;
      console.warn(`[tts] ${e instanceof Error ? e.message : String(e)} → trying next provider`);
    }
  }
  if (!tried) return null;
  throw last ?? new Error('tts failed');
}
