// Client HTTP helpers for /api/stt (ElevenLabs Scribe) and /api/config. The brain calls live in
// components/brainBridge.ts. No TTS endpoints exist (Sollu uses only doctor voice recordings and sliced clips).
import type { Lang } from '../../shared/types';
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
      const keyNotSet = res.status === 503;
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
        provider: 'elevenlabs',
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

/** Convenience wrapper over sttRequest returning the response or null on any error. */
export async function transcribeRemote(
  wav: Blob,
  lang: SttLang | Lang = 'tam',
): Promise<ServerSttResponse | null> {
  const out = await sttRequest(wav, lang);
  return out.ok ? out.data : null;
}
