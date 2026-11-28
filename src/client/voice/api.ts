// Client HTTP helpers for /api/stt, /api/config, and brain endpoints (/api/parse, /api/classify).
// No TTS endpoints exist (Sollu uses only doctor voice recordings and sliced clips).
import type { DoseEvent, FollowUpResult, Lang, Plan } from '../../shared/types';
import type {
  ServerSttResponse,
  SttLang,
  SttRequestOutcome,
  VoiceServerConfig,
  WordTiming,
} from './types';

function toSttLang(lang?: SttLang | Lang): SttLang {
  if (
    lang === 'ta' ||
    lang === 'tam' ||
    lang === 'en' ||
    lang === 'eng' ||
    lang === 'hi' ||
    lang === 'hin' ||
    lang === 'kn' ||
    lang === 'kan' ||
    lang === 'auto'
  ) {
    return lang;
  }
  return 'tam';
}

function combineSignals(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!external) return timeout;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([timeout, external]);
  return external;
}

async function postJson<T>(url: string, body: unknown, timeoutMs: number): Promise<T | null> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      if (res.status !== 501) console.warn(`[api] ${url} → ${res.status}`);
      return null;
    }
    return (await res.json()) as T;
  } catch (e) {
    console.warn(`[api] ${url} failed`, e);
    return null;
  }
}

/** Fetch active server provider config and ElevenLabs budget status. */
export async function fetchConfig(): Promise<VoiceServerConfig | null> {
  try {
    const res = await fetch('/api/config', { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    return (await res.json()) as VoiceServerConfig;
  } catch {
    return null;
  }
}

/**
 * Send a 16 kHz mono WAV Blob to POST /api/stt?lang=auto|ta|en|kn.
 * Returns a discriminated union with detailed error flags (budgetReached, rateLimited, keyNotSet).
 */
export async function sttRequest(
  wav: Blob,
  lang: SttLang | Lang = 'tam',
  signal?: AbortSignal,
): Promise<SttRequestOutcome> {
  const qLang = toSttLang(lang);
  try {
    const res = await fetch(`/api/stt?lang=${encodeURIComponent(qLang)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: wav,
      signal: combineSignals(35_000, signal),
    });

    if (!res.ok) {
      let errMsg = `HTTP ${res.status}`;
      let retryAfterSec: number | undefined;
      try {
        const j = (await res.json()) as { error?: string; retryAfterSec?: number };
        if (typeof j.error === 'string' && j.error) errMsg = j.error;
        if (typeof j.retryAfterSec === 'number') retryAfterSec = j.retryAfterSec;
      } catch {
        /* ignore non-JSON error body */
      }
      const keyNotSet = res.status === 501;
      const budgetReached = res.status === 429 && errMsg.toLowerCase().includes('budget');
      const rateLimited = res.status === 429 && !budgetReached;
      if (!keyNotSet && !budgetReached) {
        console.warn(`[api] /api/stt → ${res.status}: ${errMsg}`);
      }
      return {
        ok: false,
        error: {
          status: res.status,
          message: errMsg,
          keyNotSet,
          budgetReached,
          rateLimited,
          retryAfterSec,
        },
      };
    }

    const raw = (await res.json()) as Partial<ServerSttResponse>;
    const words: WordTiming[] = Array.isArray(raw.words)
      ? raw.words
          .filter((w): w is WordTiming => !!w && typeof w.text === 'string' && w.text.trim().length > 0)
          .map((w) => ({
            text: w.text.trim(),
            start: typeof w.start === 'number' && Number.isFinite(w.start) ? w.start : 0,
            end: typeof w.end === 'number' && Number.isFinite(w.end) ? w.end : 0,
          }))
      : [];

    return {
      ok: true,
      data: {
        text: typeof raw.text === 'string' ? raw.text.trim() : '',
        words,
        language: typeof raw.language === 'string' ? raw.language : qLang,
        provider: raw.provider === 'openai' ? 'openai' : 'elevenlabs',
      },
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn('[api] /api/stt failed', msg);
    return {
      ok: false,
      error: { message: msg },
    };
  }
}

/** Convenience wrapper over sttRequest returning the response or null on any error/501/429. */
export async function transcribeRemote(
  wav: Blob,
  lang: SttLang | Lang = 'tam',
): Promise<ServerSttResponse | null> {
  const out = await sttRequest(wav, lang);
  return out.ok ? out.data : null;
}

/** LLM plan parse (already passed through normalizePlan on the server). */
export async function parseRemote(transcript: string): Promise<Plan | null> {
  const plan = await postJson<Plan>('/api/parse', { transcript }, 45_000);
  return plan && Array.isArray(plan.medicines) && plan.followUp ? plan : null;
}

/** LLM classification of a patient's reply to a reminder. */
export async function classifyRemote(words: string, dose: DoseEvent): Promise<FollowUpResult | null> {
  const r = await postJson<FollowUpResult>('/api/classify', { words, dose }, 20_000);
  return r && typeof r.intent === 'string' ? r : null;
}
