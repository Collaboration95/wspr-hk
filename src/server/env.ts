// Env helpers. A value that is empty or still the .env.example placeholder ("your-...") counts as unset.

export function env(k: string): string | undefined {
  const v = process.env[k]?.trim();
  if (!v || v.startsWith('your-')) return undefined;
  return v;
}

export const has = (k: string) => env(k) !== undefined;

/** The two keys Sollu needs. Both are required: without either, recording is disabled ("key not set"). */
export const REQUIRED_KEYS = ['ELEVENLABS_API_KEY', 'OPENAI_API_KEY'] as const;
export type RequiredKey = (typeof REQUIRED_KEYS)[number];

/** Required keys that are unset (or still the .env.example placeholder). */
export const missingKeys = (): RequiredKey[] => REQUIRED_KEYS.filter((k) => !has(k));

/** Error thrown by a provider call. `status` is the upstream HTTP status when there was one. */
export class ProviderError extends Error {
  constructor(
    public provider: string,
    message: string,
    public status?: number,
  ) {
    super(`${provider}: ${message}`);
  }
}

/** fetch with a timeout; throws ProviderError on network error or non-2xx. */
export async function fetchOk(provider: string, url: string, init: RequestInit, timeoutMs = 30_000): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new ProviderError(provider, `network error: ${(e as Error).message}`);
  }
  if (!res.ok) {
    let body = '';
    try {
      body = (await res.text()).slice(0, 300);
    } catch {
      /* ignore */
    }
    throw new ProviderError(provider, `HTTP ${res.status} ${body}`, res.status);
  }
  return res;
}
