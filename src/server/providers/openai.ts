// OpenAI over raw fetch (no SDK). STT and chat JSON (no TTS).
import { DRUG_TERMS, ProviderError, env, fetchOk } from '../env';
import type { SttLang, SttWord } from './stt';

const BASE = 'https://api.openai.com/v1';
const auth = (key: string) => ({ Authorization: `Bearer ${key}` });

export interface OpenAiSttResult {
  text: string;
  words: SttWord[];
  language: string;
}

interface OpenAiVerboseJson {
  text?: string;
  language?: string;
  words?: Array<{ word?: string; text?: string; start?: number; end?: number }>;
}

function toOpenAiIso1(lang: SttLang): string | null {
  if (lang === 'auto') return null;
  if (lang === 'ta' || lang === 'tam') return 'ta';
  if (lang === 'en' || lang === 'eng') return 'en';
  if (lang === 'kn' || lang === 'kan') return 'kn';
  if (lang === 'hi' || lang === 'hin') return 'hi';
  return null;
}

function normalizeOpenAiLang(raw: string | undefined, fallback: SttLang): string {
  if (!raw) return fallback === 'ta' ? 'tam' : fallback === 'en' ? 'eng' : fallback === 'kn' ? 'kan' : fallback === 'hi' ? 'hin' : fallback;
  const s = raw.trim().toLowerCase();
  if (s === 'tamil' || s === 'tam' || s === 'ta') return 'tam';
  if (s === 'english' || s === 'eng' || s === 'en') return 'eng';
  if (s === 'kannada' || s === 'kan' || s === 'kn') return 'kan';
  return s;
}

/**
 * POST /v1/audio/transcriptions.
 * Uses whisper-1 with verbose_json + word timestamps by default (or OPENAI_STT_MODEL first if set).
 */
export async function openaiStt(wav: Buffer, lang: SttLang, key: string): Promise<OpenAiSttResult> {
  const configured = env('OPENAI_STT_MODEL');
  const models = configured ? [...new Set([configured, 'whisper-1'])] : ['whisper-1', 'gpt-4o-transcribe'];
  const prompt = `Tamil Nadu or Karnataka clinic visit. Write Tamil in Tamil script, Kannada in Kannada script, and English in English. Never romanise. Common drug names: ${DRUG_TERMS.join(', ')}.`;
  const iso1 = toOpenAiIso1(lang);

  let last: unknown;
  for (const model of models) {
    const attempt = async (verbose: boolean): Promise<OpenAiSttResult> => {
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav');
      fd.append('model', model);
      if (iso1) fd.append('language', iso1);
      fd.append('prompt', prompt);
      if (verbose) {
        fd.append('response_format', 'verbose_json');
        fd.append('timestamp_granularities[]', 'word');
      } else {
        fd.append('response_format', 'json');
      }
      const res = await fetchOk('openai', `${BASE}/audio/transcriptions`, {
        method: 'POST',
        headers: auth(key),
        body: fd,
      });
      const j = (await res.json()) as OpenAiVerboseJson;
      const words: SttWord[] = Array.isArray(j.words)
        ? j.words
            .map((w) => ({
              text: (w.word ?? w.text ?? '').trim(),
              start: typeof w.start === 'number' && Number.isFinite(w.start) ? w.start : 0,
              end: typeof w.end === 'number' && Number.isFinite(w.end) ? w.end : 0,
            }))
            .filter((w) => w.text.length > 0)
        : [];
      return {
        text: (j.text ?? '').trim(),
        words,
        language: normalizeOpenAiLang(j.language, lang),
      };
    };

    try {
      const supportsVerbose = model === 'whisper-1';
      try {
        return await attempt(supportsVerbose);
      } catch (e) {
        if (supportsVerbose && e instanceof ProviderError && e.status === 400) {
          return await attempt(false);
        }
        throw e;
      }
    } catch (e) {
      last = e;
      console.warn(`[stt] openai ${model}: ${(e as Error).message}`);
    }
  }
  throw last;
}

/** POST /v1/chat/completions with JSON output. Returns the message text. */
export async function openaiChat(system: string, user: string, maxTokens: number, key: string): Promise<string> {
  const base = {
    model: env('OPENAI_MODEL') ?? 'gpt-5-mini',
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    response_format: { type: 'json_object' },
    max_completion_tokens: maxTokens,
  };
  const send = (body: object) =>
    fetchOk(
      'openai',
      `${BASE}/chat/completions`,
      { method: 'POST', headers: { ...auth(key), 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      60_000,
    );
  let res: Response;
  try {
    // Reasoning models: keep it fast. Non-reasoning models reject the param → retry without it.
    res = await send({ ...base, reasoning_effort: 'low' });
  } catch (e) {
    if (e instanceof ProviderError && e.status === 400) res = await send(base);
    else throw e;
  }
  const j = (await res.json()) as { choices?: { message?: { content?: string | null; refusal?: string | null } }[] };
  const msg = j.choices?.[0]?.message;
  if (msg?.refusal) throw new ProviderError('openai', 'refused');
  return msg?.content ?? '';
}
