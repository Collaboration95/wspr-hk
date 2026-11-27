// Server-side speech-to-text. Input: 16 kHz mono WAV bytes (the client converts before upload).
// Order: Wispr Flow → ElevenLabs Scribe → OpenAI → Sarvam Saaras. Any provider error falls through to the next.
import type { Lang } from '../../shared/types';
import { DRUG_TERMS, ProviderError, env, fetchOk } from '../env';
import { openaiStt } from './openai';

export type SttProvider = 'wispr' | 'sarvam' | 'elevenlabs' | 'openai';
export interface SttResult { text: string; provider: SttProvider }

const BCP47: Record<Lang, string> = { ta: 'ta-IN', en: 'en-IN', hi: 'hi-IN' };

/** Wispr Flow Voice Interface API, REST. https://api-docs.wisprflow.ai/rest_api_transcribe */
async function wispr(wav: Buffer, lang: Lang, key: string): Promise<string> {
  const url = env('WISPR_API_URL') ?? 'https://platform-api.wisprflow.ai/api/v1/dash/api';
  // Tanglish: tell Wispr both languages are expected (one code would force a single language).
  const language = lang === 'en' ? ['en', 'ta'] : [lang, 'en'];
  const res = await fetchOk('wispr', url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audio: wav.toString('base64'),
      language,
      context: { app: { name: 'Sollu', type: 'other' }, dictionary_context: DRUG_TERMS },
      // Legacy field; the docs say it is ignored when `context` is present, but the OpenAPI spec marks it required.
      properties: { language: language[0], app_type: 'other', dictionary: DRUG_TERMS },
    }),
  });
  const j = (await res.json()) as { text?: string };
  return j.text ?? '';
}

/** Sarvam Saaras. https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe (REST ≤ 30 s audio). */
async function sarvam(wav: Buffer, lang: Lang, key: string): Promise<string> {
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav');
  fd.append('model', env('SARVAM_STT_MODEL') ?? 'saaras:v4');
  fd.append('mode', env('SARVAM_STT_MODE') ?? 'codemix');
  // Doctor Tanglish ('en') → auto-detect with codemix; patient flow → its own language.
  fd.append('language_code', lang === 'en' ? 'unknown' : BCP47[lang]);
  fd.append('keyterms', JSON.stringify(DRUG_TERMS));
  const res = await fetchOk('sarvam', 'https://api.sarvam.ai/speech-to-text', {
    method: 'POST',
    headers: { 'api-subscription-key': key },
    body: fd,
  });
  const j = (await res.json()) as { transcript?: string };
  return j.transcript ?? '';
}

/** ElevenLabs Scribe. https://elevenlabs.io/docs/api-reference/speech-to-text/convert */
async function elevenlabs(wav: Buffer, lang: Lang, key: string): Promise<string> {
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav');
  fd.append('model_id', env('ELEVENLABS_STT_MODEL') ?? 'scribe_v2');
  // Tanglish: leave English/code-mixed audio on auto-detect; force Tamil/Hindi only for the patient flow.
  if (lang !== 'en') fd.append('language_code', lang);
  const res = await fetchOk('elevenlabs', 'https://api.elevenlabs.io/v1/speech-to-text', {
    method: 'POST',
    headers: { 'xi-api-key': key },
    body: fd,
  });
  const j = (await res.json()) as { text?: string };
  return j.text ?? '';
}

const CHAIN: { name: SttProvider; key: string; run: (wav: Buffer, lang: Lang, key: string) => Promise<string> }[] = [
  { name: 'wispr', key: 'WISPR_API_KEY', run: wispr },
  { name: 'elevenlabs', key: 'ELEVENLABS_API_KEY', run: elevenlabs },
  { name: 'openai', key: 'OPENAI_API_KEY', run: openaiStt },
  { name: 'sarvam', key: 'SARVAM_API_KEY', run: sarvam },
];

/** First configured STT provider, or null (→ browser speech). */
export const sttProvider = (): SttProvider | null => CHAIN.find((p) => env(p.key))?.name ?? null;

/** Returns null when no STT key is set. Throws the last error when every configured provider failed. */
export async function transcribe(wav: Buffer, lang: Lang): Promise<SttResult | null> {
  let last: unknown = null;
  let tried = false;
  for (const p of CHAIN) {
    const key = env(p.key);
    if (!key) continue;
    tried = true;
    try {
      const text = (await p.run(wav, lang, key)).trim();
      return { text, provider: p.name };
    } catch (e) {
      last = e;
      console.warn(`[stt] ${e instanceof ProviderError ? e.message : String(e)} → trying next provider`);
    }
  }
  if (!tried) return null;
  throw last ?? new Error('stt failed');
}
