import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProviderConfig } from '../shared/types';
import { brainRouter } from './brain';
import {
  BudgetExceededError,
  checkElevenLabsBudget,
  createIpRateLimiter,
  getCachedElevenLabsBudget,
} from './creditGuard';
import { env, has, missingKeys } from './env';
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
  const missing = missingKeys();
  return {
    stt: sttProvider(),
    llm: has('OPENAI_API_KEY') ? 'openai' : null,
    ready: missing.length === 0,
    missing,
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

export async function createApp(): Promise<express.Express> {
  const app = express();
  // No proxy in front by default: trusting X-Forwarded-For would let any client pick its own
  // rate-limit bucket. Set TRUST_PROXY=1 only when the app sits behind a real reverse proxy.
  app.set('trust proxy', env('TRUST_PROXY') === '1' ? 1 : false);
  app.use(express.json({ limit: '1mb' }));

  const sttRateLimiter = createIpRateLimiter();

  const notSet = (res: Response) => res.status(503).json({ error: 'key not set', missing: ['ELEVENLABS_API_KEY'] });
  const failed = (res: Response, where: string, e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[${where}] ${msg}`);
    res.status(502).json({ error: msg });
  };

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  // Read at boot by the client to decide the "key not set" banner and which controls are enabled.
  // Never calls out: the credit budget is checked on each /api/stt call and reported here once known.
  app.get('/api/config', (_req, res) => {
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

  // Brain: OpenAI structured outputs only. 503 "key not set" without OPENAI_API_KEY, 502 on an OpenAI error.
  app.use('/api', brainRouter);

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
