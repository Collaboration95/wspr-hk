// Server-side speech-to-text. Input: 16 kHz mono WAV bytes.
// ElevenLabs Scribe v2 only. There is no other provider and no cached stand-in:
// without ELEVENLABS_API_KEY, /api/stt answers 503 "key not set".
// Live STT language default: 'tam' (Tamil + English mix returned in mixed script).
import { BudgetExceededError, checkElevenLabsBudget, markElevenLabsBudgetStale } from '../creditGuard';
import { env, fetchOk } from '../env';

export type SttLang = 'auto' | 'ta' | 'tam' | 'en' | 'eng' | 'hi' | 'hin' | 'kn' | 'kan';
export type SttProvider = 'elevenlabs';

export interface SttWord {
  text: string;
  start: number;
  end: number;
}

export interface SttResult {
  text: string;
  words: SttWord[];
  language: string;
  provider: SttProvider;
}

interface ScribeWordRaw {
  text?: string;
  start?: number;
  end?: number;
  type?: string;
}

interface ScribeResponseRaw {
  text?: string;
  language_code?: string;
  language_probability?: number;
  words?: ScribeWordRaw[];
}

const TO_SCRIBE_LANG: Record<Exclude<SttLang, 'auto'>, string> = {
  ta: 'tam',
  tam: 'tam',
  en: 'eng',
  eng: 'eng',
  hi: 'hin',
  hin: 'hin',
  kn: 'kan',
  kan: 'kan',
};

/** Parse query param `lang`; defaults to 'tam' for Tamil + English mixed script. */
export function parseSttLang(v: unknown): SttLang {
  if (
    v === 'auto' ||
    v === 'ta' ||
    v === 'tam' ||
    v === 'en' ||
    v === 'eng' ||
    v === 'hi' ||
    v === 'hin' ||
    v === 'kn' ||
    v === 'kan'
  ) {
    return v;
  }
  return 'tam';
}

/**
 * ElevenLabs Scribe v2 speech-to-text with word-level timestamps.
 * Verified call: multipart POST https://api.elevenlabs.io/v1/speech-to-text
 * with model_id=scribe_v2, timestamps_granularity=word, language_code=tam (omitted when auto).
 * Response words have type 'word' | 'spacing'; keep only 'word'.
 */
async function elevenlabsScribe(
  wav: Buffer,
  lang: SttLang,
  key: string,
): Promise<Omit<SttResult, 'provider'>> {
  const budget = await checkElevenLabsBudget(key);
  if (budget?.budgetReached) {
    throw new BudgetExceededError(budget);
  }

  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav');
  fd.append('model_id', env('ELEVENLABS_STT_MODEL') ?? 'scribe_v2');
  fd.append('timestamps_granularity', 'word');
  // Send language_code only when not auto.
  if (lang !== 'auto') {
    fd.append('language_code', TO_SCRIBE_LANG[lang]);
  }

  let res: Response;
  try {
    res = await fetchOk('elevenlabs', 'https://api.elevenlabs.io/v1/speech-to-text', {
      method: 'POST',
      headers: { 'xi-api-key': key },
      body: fd,
    });
  } finally {
    markElevenLabsBudgetStale();
  }

  const j = (await res.json()) as ScribeResponseRaw;
  const words: SttWord[] = Array.isArray(j.words)
    ? j.words
        .filter((w) => {
          if (w.type !== undefined) return w.type === 'word' && typeof w.text === 'string' && w.text.trim().length > 0;
          return typeof w.text === 'string' && w.text.trim().length > 0;
        })
        .map((w) => ({
          text: (w.text ?? '').trim(),
          start: typeof w.start === 'number' && Number.isFinite(w.start) ? w.start : 0,
          end: typeof w.end === 'number' && Number.isFinite(w.end) ? w.end : 0,
        }))
    : [];

  const fallbackLang = lang === 'auto' ? 'auto' : TO_SCRIBE_LANG[lang];
  return {
    text: (j.text ?? '').trim(),
    words,
    language: typeof j.language_code === 'string' && j.language_code.trim() ? j.language_code.trim() : fallbackLang,
  };
}

/** 'elevenlabs' when ELEVENLABS_API_KEY is set, else null ("key not set"). */
export function sttProvider(): SttProvider | null {
  return env('ELEVENLABS_API_KEY') ? 'elevenlabs' : null;
}

/**
 * Transcribe 16 kHz mono WAV audio with ElevenLabs Scribe.
 * Returns null when ELEVENLABS_API_KEY is not set.
 * Throws BudgetExceededError when the ElevenLabs credit cap is reached, and the provider error otherwise.
 */
export async function transcribe(wav: Buffer, lang: SttLang = 'tam'): Promise<SttResult | null> {
  const key = env('ELEVENLABS_API_KEY');
  if (!key) return null;
  const out = await elevenlabsScribe(wav, lang, key);
  return { ...out, provider: 'elevenlabs' };
}
