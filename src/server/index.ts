import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Lang, ProviderConfig } from '../shared/types';
import { sttProvider, transcribe } from './providers/stt';
import { synthesize, ttsProvider } from './providers/tts';
import { classifyLLM, llmProvider, parsePlanLLM } from './providers/llm';

const app = express();
app.use(express.json({ limit: '15mb' }));

export function providerConfig(): ProviderConfig {
  return {
    stt: sttProvider(),
    tts: ttsProvider(),
    llm: llmProvider(),
  };
}

const toLang = (v: unknown): Lang => (v === 'ta' || v === 'hi' || v === 'en' ? v : 'ta');
const notSet = (res: Response) => res.status(501).json({ error: 'key not set' });
const failed = (res: Response, where: string, e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  console.error(`[${where}] ${msg}`);
  res.status(502).json({ error: msg });
};

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.get('/api/config', (_req, res) => res.json(providerConfig()));

/** POST /api/stt?lang=ta|en|hi  body: raw 16 kHz mono WAV (Content-Type audio/wav). → { text, provider } */
app.post('/api/stt', express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '25mb' }), async (req, res) => {
  if (!providerConfig().stt) return notSet(res);
  const body = req.body;
  if (!Buffer.isBuffer(body) || body.length < 100) return res.status(400).json({ error: 'send audio/wav bytes as the body' });
  try {
    const out = await transcribe(body, toLang(req.query.lang));
    if (!out) return notSet(res);
    res.json(out);
  } catch (e) {
    failed(res, 'stt', e);
  }
});

/** POST /api/tts { text, lang } → audio bytes (audio/wav from Sarvam, audio/mpeg from ElevenLabs) */
app.post('/api/tts', async (req, res) => {
  if (!providerConfig().tts) return notSet(res);
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text) return res.status(400).json({ error: 'text required' });
  try {
    const out = await synthesize(text, toLang(req.body?.lang));
    if (!out) return notSet(res);
    res.set('Content-Type', out.contentType).set('X-Provider', out.provider).send(out.audio);
  } catch (e) {
    failed(res, 'tts', e);
  }
});

/** POST /api/parse { transcript } → Plan (normalized) */
app.post('/api/parse', async (req, res) => {
  if (!providerConfig().llm) return notSet(res);
  const transcript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim() : '';
  if (!transcript) return res.status(400).json({ error: 'transcript required' });
  try {
    res.json(await parsePlanLLM(transcript));
  } catch (e) {
    failed(res, 'parse', e);
  }
});

/** POST /api/classify { words, dose } → FollowUpResult */
app.post('/api/classify', async (req, res) => {
  if (!providerConfig().llm) return notSet(res);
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
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist/client');
  app.use(express.static(root));
  app.get('*', (_req, res) => res.sendFile(path.join(root, 'index.html')));
}

// Last-resort error handler (bad JSON bodies, oversize payloads): reply, never crash.
app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[server]', err.message);
  if (!res.headersSent) res.status(err.status ?? 500).json({ error: err.message });
});

process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Sollu listening on http://localhost:${port}`, providerConfig()));
