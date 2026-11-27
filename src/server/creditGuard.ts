// ElevenLabs credit guard (polls /v1/user/subscription at most once per minute)
// and simple in-memory sliding-window per-IP rate limiter for /api/stt.
import { env, fetchOk } from './env';

export const DEFAULT_ELEVENLABS_CREDIT_CAP = 20_000;
const SUBSCRIPTION_CACHE_TTL_MS = 60_000;
const SUBSCRIPTION_URL = 'https://api.elevenlabs.io/v1/user/subscription';

export interface ElevenLabsBudget {
  characterCount: number;
  characterLimit: number;
  cap: number;
  remaining: number;
  budgetReached: boolean;
  checkedAt: number;
}

export class BudgetExceededError extends Error {
  readonly status = 429;
  constructor(public readonly budget: ElevenLabsBudget) {
    super('demo budget reached');
    this.name = 'BudgetExceededError';
  }
}

export function getElevenLabsCreditCap(): number {
  const raw = env('ELEVENLABS_CREDIT_CAP');
  if (raw === undefined) return DEFAULT_ELEVENLABS_CREDIT_CAP;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_ELEVENLABS_CREDIT_CAP;
}

let cachedBudget: ElevenLabsBudget | null = null;
let cachedKeyFingerprint: string | null = null;
let inFlight: Promise<ElevenLabsBudget | null> | null = null;

/** Non-sensitive cache key so swapping ELEVENLABS_API_KEY in tests invalidates cache without storing the secret. */
function keyFingerprint(key: string): string {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${key.length}:${(h >>> 0).toString(16)}`;
}

/** Return the last cached ElevenLabs budget snapshot without hitting the network. */
export function getCachedElevenLabsBudget(): ElevenLabsBudget | null {
  const key = env('ELEVENLABS_API_KEY');
  if (!key || !cachedBudget) return null;
  if (cachedKeyFingerprint !== keyFingerprint(key)) return null;
  const cap = getElevenLabsCreditCap();
  return {
    ...cachedBudget,
    cap,
    remaining: Math.max(0, cap - cachedBudget.characterCount),
    budgetReached: cachedBudget.characterCount >= cap,
  };
}

/** Force the next budget check to re-poll (called after each billed Scribe call, so a burst can't outrun the 60 s cache). */
export function markElevenLabsBudgetStale(): void {
  if (cachedBudget) cachedBudget = { ...cachedBudget, checkedAt: 0 };
}

/** Clear cached ElevenLabs subscription info (useful for tests). */
export function resetElevenLabsBudgetCache(): void {
  cachedBudget = null;
  cachedKeyFingerprint = null;
  inFlight = null;
}

/**
 * Poll ElevenLabs /v1/user/subscription at most once per minute and return current credit status.
 * Returns null if no ELEVENLABS_API_KEY is configured or if the initial poll fails.
 */
export async function checkElevenLabsBudget(
  apiKey: string | undefined = env('ELEVENLABS_API_KEY'),
  forceRefresh = false,
): Promise<ElevenLabsBudget | null> {
  if (!apiKey) return null;
  const fp = keyFingerprint(apiKey);
  const cap = getElevenLabsCreditCap();
  const now = Date.now();

  if (!forceRefresh && cachedBudget && cachedKeyFingerprint === fp && now - cachedBudget.checkedAt < SUBSCRIPTION_CACHE_TTL_MS) {
    return {
      ...cachedBudget,
      cap,
      remaining: Math.max(0, cap - cachedBudget.characterCount),
      budgetReached: cachedBudget.characterCount >= cap,
    };
  }

  if (inFlight && !forceRefresh) return inFlight;

  let task!: Promise<ElevenLabsBudget | null>;
  task = (async (): Promise<ElevenLabsBudget | null> => {
    try {
      const res = await fetchOk(
        'elevenlabs-subscription',
        SUBSCRIPTION_URL,
        { method: 'GET', headers: { 'xi-api-key': apiKey } },
        10_000,
      );
      const data = (await res.json()) as { character_count?: unknown; character_limit?: unknown };
      const characterCount = typeof data.character_count === 'number' && Number.isFinite(data.character_count)
        ? data.character_count
        : 0;
      const characterLimit = typeof data.character_limit === 'number' && Number.isFinite(data.character_limit)
        ? data.character_limit
        : 0;
      const snapshot: ElevenLabsBudget = {
        characterCount,
        characterLimit,
        cap,
        remaining: Math.max(0, cap - characterCount),
        budgetReached: characterCount >= cap,
        checkedAt: Date.now(),
      };
      cachedBudget = snapshot;
      cachedKeyFingerprint = fp;
      return snapshot;
    } catch (e) {
      console.warn(`[credit-guard] subscription check failed: ${e instanceof Error ? e.message : String(e)}`);
      if (cachedBudget && cachedKeyFingerprint === fp) {
        return {
          ...cachedBudget,
          cap,
          remaining: Math.max(0, cap - cachedBudget.characterCount),
          budgetReached: cachedBudget.characterCount >= cap,
        };
      }
      return null;
    } finally {
      if (inFlight === task) inFlight = null;
    }
  })();

  inFlight = task;
  return task;
}

// ---------- Per-IP sliding-window rate limiter ----------

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

export interface RateLimiter {
  consume(ip: string): RateLimitDecision;
  reset(): void;
}

export function createIpRateLimiter(opts?: { maxPerWindow?: number; windowMs?: number }): RateLimiter {
  const windowMs = opts?.windowMs ?? 60 * 60 * 1000;
  const buckets = new Map<string, number[]>();

  const getLimit = (): number => {
    if (opts?.maxPerWindow !== undefined) return opts.maxPerWindow;
    const raw = env('STT_RATE_LIMIT_PER_HOUR');
    if (raw === undefined) return 60;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 60;
  };

  function pruneStale(now: number): void {
    if (buckets.size < 2000) return;
    const cutoff = now - windowMs;
    for (const [k, stamps] of buckets) {
      const fresh = stamps.filter((t) => t > cutoff);
      if (fresh.length === 0) buckets.delete(k);
      else buckets.set(k, fresh);
    }
  }

  return {
    consume(ip: string): RateLimitDecision {
      const limit = getLimit();
      const now = Date.now();
      const cutoff = now - windowMs;
      pruneStale(now);

      const key = ip || 'unknown';
      const recent = (buckets.get(key) ?? []).filter((t) => t > cutoff);

      if (recent.length >= limit) {
        buckets.set(key, recent);
        const oldest = recent[0] ?? now;
        const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
        return { allowed: false, limit, remaining: 0, retryAfterSec };
      }

      recent.push(now);
      buckets.set(key, recent);
      return {
        allowed: true,
        limit,
        remaining: Math.max(0, limit - recent.length),
        retryAfterSec: 0,
      };
    },
    reset(): void {
      buckets.clear();
    },
  };
}
