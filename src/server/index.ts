import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProviderConfig } from '../shared/types';
import {
  BudgetExceededError,
  checkElevenLabsBudget,
  createIpRateLimiter,
  getCachedElevenLabsBudget,
} from './creditGuard';
import { env } from './env';
import { classifyLLM, llmProvider, parsePlanLLM } from './providers/llm';
import { parseSttLang, sttProvider, transcribe } from './providers/stt';

export interface ExtendedProviderConfig extends ProviderConfig {
  sttBudget?: {
    used: number;
    limit: number;
    cap: number;
    remaining: number;
    reached: boolean;
  } | null;
}

export function providerConfig(): ExtendedProviderConfig {
  const budget = getCachedElevenLabsBudget();
  return {
    stt: sttProvider(),
    tts: null,
    llm: llmProvider(),
    sttBudget: budget
      ? {
          used: budget.characterCount,
          limit: budget.characterLimit,
          cap: budget.cap,
          remaining: budget.remaining,
          reached: budget.budgetReached,
        }
      : null,
  };
}

/**
 * Mount optional `src/server/brain.ts` router if the brain agent has created it.
 * Supports default export, `brainRouter`, `router`, or `mountBrain(app)` / `registerBrain(app)`.
 */
async function mountBrainIfPresent(target: express.Express): Promise<boolean> {
  try {
    const brainPath: string = './brain';
    const mod = (await import(brainPath)) as Record<string, unknown>;
    const mountFn =
      typeof mod.mountBrain === 'function'
        ? mod.mountBrain
        : typeof mod.registerBrain === 'function'
          ? mod.registerBrain
          : null;
    if (mountFn) {
      (mountFn as (a: express.Express) => void)(target);
      return true;
    }
    const router = (mod.default ?? mod.brainRouter ?? mod.router) as express.Router | undefined;
    if (router && typeof router === 'function') {
      const stack = (router as unknown as { stack?: { route?: { path?: string } }[] }).stack ?? [];
      const hasApiPrefix = stack.some(
        (layer) => typeof layer.route?.path === 'string' && layer.route.path.startsWith('/api/'),
      );
      if (hasApiPrefix) target.use(router);
      else target.use('/api', router);
      return true;
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    const msg = e instanceof Error ? e.message : String(e);
    if (code !== 'ERR_MODULE_NOT_FOUND' && !msg.includes('Cannot find module') && !msg.includes('Cannot find package')) {
      console.warn('[brain] failed to mount optional src/server/brain.ts:', msg);
    }
  }
  return false;
}

export async function createApp(): Promise<express.Express> {
  const app = express();
  // No proxy in front by default: trusting X-Forwarded-For would let any client pick its own
  // rate-limit bucket. Set TRUST_PROXY=1 only when the app sits behind a real reverse proxy.
  app.set('trust proxy', env('TRUST_PROXY') === '1' ? 1 : false);
  app.use(express.json({ limit: '1mb' }));

  const sttRateLimiter = createIpRateLimiter();

  const notSet = (res: Response) => res.status(501).json({ error: 'key not set' });
  const failed = (res: Response, where: string, e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[${where}] ${msg}`);
    res.status(502).json({ error: msg });
  };

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  app.get('/api/config', async (_req, res) => {
    if (env('ELEVENLABS_API_KEY')) {
      await checkElevenLabsBudget();
    }
    res.json(providerConfig());
  });

  /**
   * POST /api/stt?lang=auto|ta|en|hi|kn (or Scribe codes tam|eng|hin|kan)
   * Body: raw 16 kHz mono WAV bytes (Content-Type: audio/wav or application/octet-stream)
   * Returns: { text, words: [{ text, start, end }], language, provider }
   */
  app.post('/api/stt', express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '6mb' /* ~3 min of 16 kHz mono WAV */ }), async (req, res) => {
    if (!sttProvider()) return notSet(res);

    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length < 100) {
      return res.status(400).json({ error: 'send audio/wav bytes as the body' });
    }

    // Check ElevenLabs credit cap before consuming a rate-limit slot.
    if (env('ELEVENLABS_API_KEY')) {
      const budget = await checkElevenLabsBudget();
      if (budget?.budgetReached) {
        return res.status(429).json({
          error: 'demo budget reached',
          characterCount: budget.characterCount,
          characterLimit: budget.characterLimit,
          cap: budget.cap,
        });
      }
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const decision = sttRateLimiter.consume(clientIp);
    res.set('X-RateLimit-Limit', String(decision.limit));
    res.set('X-RateLimit-Remaining', String(decision.remaining));
    if (!decision.allowed) {
      res.set('Retry-After', String(decision.retryAfterSec));
      return res.status(429).json({
        error: 'rate limit exceeded',
        retryAfterSec: decision.retryAfterSec,
      });
    }

    try {
      const out = await transcribe(body, parseSttLang(req.query.lang));
      if (!out) return notSet(res);
      res.json(out);
    } catch (e) {
      if (e instanceof BudgetExceededError) {
        return res.status(429).json({
          error: 'demo budget reached',
          characterCount: e.budget.characterCount,
          characterLimit: e.budget.characterLimit,
          cap: e.budget.cap,
        });
      }
      failed(res, 'stt', e);
    }
  });

  // Mount optional brain router (owned by brain agent) before fallback parse/classify routes.
  await mountBrainIfPresent(app);

  /** Fallback POST /api/parse { transcript } → Plan (normalized) */
  app.post('/api/parse', async (req, res) => {
    if (!llmProvider()) return notSet(res);
    const transcript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim() : '';
    if (!transcript) return res.status(400).json({ error: 'transcript required' });
    try {
      res.json(await parsePlanLLM(transcript));
    } catch (e) {
      failed(res, 'parse', e);
    }
  });

  /** Fallback POST /api/classify { words, dose } → FollowUpResult */
  app.post('/api/classify', async (req, res) => {
    if (!llmProvider()) return notSet(res);
    const words = typeof req.body?.words === 'string' ? req.body.words.trim() : '';
    if (!words) return res.status(400).json({ error: 'words required' });
    try {
      res.json(await classifyLLM(words, req.body?.dose ?? {}));
    } catch (e) {
      failed(res, 'classify', e);
    }
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'not found' }));

  if (process.env.NODE_ENV === 'production') {
    const serverDir = path.dirname(fileURLToPath(import.meta.url));
    const root = path.resolve(serverDir, '../../dist/client');
    const publicDemo = path.resolve(serverDir, '../../public/demo');
    app.use(express.static(root));
    app.use('/demo', express.static(publicDemo));
    app.use('/demo', (_req, res) => res.status(404).json({ error: 'demo asset not found' }));
    app.get('*', (_req, res) => res.sendFile(path.join(root, 'index.html')));
  }

  // Last-resort error handler (bad JSON bodies, oversize payloads): reply, never crash.
  app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[server]', err.message);
    if (!res.headersSent) res.status(err.status ?? 500).json({ error: err.message });
  });

  return app;
}

process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));

const isMain = (() => {
  try {
    const entry = process.argv[1];
    if (!entry) return false;
    return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return true;
  }
})();

if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const app = await createApp();
  app.listen(port, () => console.log(`Sollu listening on http://localhost:${port}`, providerConfig()));
}
