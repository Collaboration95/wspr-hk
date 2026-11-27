// Client calls to keyed server features. Each returns null when the key is not set (501) or the call fails,
// so callers fall back to the rule-based / browser path.
import type { DoseEvent, FollowUpResult, Lang, Plan } from '../../shared/types';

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

/** Server STT. `wav` must be 16 kHz mono WAV (see wav.ts). */
export async function transcribeRemote(wav: Blob, lang: Lang): Promise<{ text: string; provider: string } | null> {
  try {
    const res = await fetch(`/api/stt?lang=${lang}`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: wav,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      if (res.status !== 501) console.warn(`[api] /api/stt → ${res.status}`);
      return null;
    }
    return (await res.json()) as { text: string; provider: string };
  } catch (e) {
    console.warn('[api] /api/stt failed', e);
    return null;
  }
}

/** Server TTS → audio blob, or null. */
export async function ttsRemote(text: string, lang: Lang): Promise<Blob | null> {
  try {
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, lang }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      if (res.status !== 501) console.warn(`[api] /api/tts → ${res.status}`);
      return null;
    }
    return await res.blob();
  } catch (e) {
    console.warn('[api] /api/tts failed', e);
    return null;
  }
}
