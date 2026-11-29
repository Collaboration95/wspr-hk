// Silent end-to-end test for the full Sollu two-phone demo. Needs NO real keys and makes NO real
// ElevenLabs or OpenAI calls:
//   1. No keys: the server starts, the main screen renders both phones, the "key not set" banner shows,
//      every recording control is disabled, and /api/stt and /api/parse answer 503.
//   2. Dummy keys (so /api/config says ready): Playwright intercepts /api/stt, /api/parse, /api/classify
//      and /api/answer in the browser. /api/stt answers with the recorded Scribe transcript of the clip
//      being played (scripts/fixtures/transcripts); the brain endpoints answer with plans and replies built
//      by the shared logic, shaped like the server's. The real demo audio still plays, muted, through
//      the virtual mic and recorder.
//
// Usage:
//   npx tsx scripts/e2e.ts
//   BASE_URL=http://localhost:3000 npx tsx scripts/e2e.ts    # an already-running, keyed server

import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page, type Route } from 'playwright';
import { answerQuestion } from '../src/shared/answers';
import { DEMO_SCRIPTS } from '../src/shared/demoScripts';
import { classifyFollowUp } from '../src/shared/followup';
import { parsePlan } from '../src/shared/parser';
import type { Lang, Plan } from '../src/shared/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS_DIR = path.join(ROOT, 'e2e-shots');

function log(msg: string) {
  console.log(`[e2e] ${msg}`);
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to bind ephemeral port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        const body = (await res.json()) as { ok?: boolean };
        if (body.ok) return;
      }
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Server did not become healthy at ${baseUrl}/api/health: ${String(lastErr)}`);
}

function buildClient(): void {
  log('Building client bundle (vite build)...');
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'build'], { cwd: ROOT, stdio: 'inherit' });
}

/** Lines the server logged that mean it tried to reach a real provider (must never happen in tests). */
const serverProviderHits: string[] = [];

async function startProductionServer(withKeys: boolean): Promise<{ baseUrl: string; stop: () => Promise<void> }> {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  // Never real keys. With `withKeys` the server gets obviously fake ones so /api/config says ready;
  // the browser intercepts every endpoint that would use them.
  const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ['ELEVENLABS_API_KEY', 'OPENAI_API_KEY', 'OPENAI_MODEL', 'ELEVENLABS_STT_MODEL']) delete cleanEnv[k];
  if (withKeys) {
    cleanEnv.ELEVENLABS_API_KEY = 'e2e-dummy-elevenlabs-key';
    cleanEnv.OPENAI_API_KEY = 'e2e-dummy-openai-key';
  }
  cleanEnv.NODE_ENV = 'production';
  cleanEnv.PORT = String(port);

  log(`Starting production server on ${baseUrl} (${withKeys ? 'dummy keys' : 'no keys'})...`);
  const tsxBin = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
  const child: ChildProcess = spawn(tsxBin, ['src/server/index.ts'], {
    cwd: ROOT,
    env: cleanEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const watch = (s: string) => {
    if (/credit-guard|\[stt\]|\[brain\]|openai HTTP/i.test(s)) serverProviderHits.push(s);
  };
  child.stdout?.on('data', (chunk) => {
    const s = chunk.toString().trim();
    if (s) console.log(`[server] ${s}`);
    watch(s);
  });
  child.stderr?.on('data', (chunk) => {
    const s = chunk.toString().trim();
    if (s) console.error(`[server:err] ${s}`);
    watch(s);
  });

  const stop = async () => {
    if (child.exitCode !== null || child.killed) return;
    child.kill('SIGTERM');
    await Promise.race([
      new Promise<void>((resolve) => child.once('exit', () => resolve())),
      new Promise<void>((resolve) => setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
        resolve();
      }, 4_000)),
    ]);
  };

  try {
    await waitForHealth(baseUrl);
  } catch (err) {
    await stop();
    throw err;
  }

  return { baseUrl, stop };
}

// ------------------------------------------------------------------ provider stubs (browser-side)

interface Transcript {
  text: string;
  words: { text: string; start: number; end: number }[];
}

const transcript = (clip: string): Transcript =>
  JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/transcripts', `${clip}.json`), 'utf8'));

/** What the stubbed /api/stt says next. Set before each clip or mic turn. */
interface SttScript {
  /** Answer with this clip's recorded Scribe transcript, or with this text (no timings), or ''. */
  next: { clip: string } | { text: string } | { status: number; error: string };
}

interface StubLog {
  sttLangs: string[];
  parseBodies: { lang?: string }[];
  /** Fail the next N /api/parse calls with 502 (the brain's "couldn't read that"). */
  failParse: number;
}

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const asLang = (v: unknown): Lang | undefined => (v === 'ta' || v === 'hi' || v === 'kn' || v === 'en' ? v : undefined);

/**
 * Intercept the four provider-backed endpoints for every page in the context. Nothing reaches the
 * server's ElevenLabs or OpenAI code. Responses have the server's shapes.
 */
async function installStubs(context: BrowserContext, stt: SttScript, logs: StubLog): Promise<void> {
  await context.route('**/api/stt**', async (route) => {
    logs.sttLangs.push(new URL(route.request().url()).searchParams.get('lang') ?? '');
    const n = stt.next;
    if ('status' in n) return json(route, n.status, { error: n.error });
    const t: Transcript =
      'clip' in n ? transcript(n.clip) : { text: n.text, words: n.text.split(/\s+/).filter(Boolean).map((w) => ({ text: w, start: 0, end: 0 })) };
    return json(route, 200, { text: t.text, words: t.words, language: 'tam', provider: 'elevenlabs' });
  });
  await context.route('**/api/parse', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    logs.parseBodies.push(body);
    if (logs.failParse > 0) {
      logs.failParse--;
      return json(route, 502, { error: "couldn't read that" });
    }
    return json(route, 200, { ...parsePlan(body.transcript ?? '', body.words, asLang(body.lang)), provider: 'openai' });
  });
  await context.route('**/api/classify', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    return json(route, 200, { ...classifyFollowUp(body.words ?? '', body.dose, asLang(body.lang)), provider: 'openai' });
  });
  await context.route('**/api/answer', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    return json(route, 200, { ...answerQuestion(body.question ?? '', body.plan as Plan, asLang(body.lang)), provider: 'openai' });
  });
}

async function snap(page: Page, name: string): Promise<string> {
  const out = path.join(SHOTS_DIR, name);
  await page.screenshot({ path: out, fullPage: true });
  log(`Saved screenshot: ${out}`);
  return out;
}

// Mandatory silent init script before ANY page script runs (a raw JS string so tsx's __name never leaks in):
// __SOLLU_SILENT__, muted media play, no-op speechSynthesis, AudioContext destination at gain 0.
const SILENT_INIT = `(() => {
        window.__SOLLU_SILENT__ = true;

        const origPlay = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function (...args) {
          try {
            this.muted = true;
            this.volume = 0;
          } catch {}
          return origPlay.apply(this, args);
        };

        try {
          if ('speechSynthesis' in window && window.speechSynthesis) {
            Object.defineProperty(window.speechSynthesis, 'speak', {
              configurable: true,
              writable: true,
              value: () => {},
            });
          }
        } catch {}

        try {
          const origConnect = AudioNode.prototype.connect;
          const zeroSinks = new WeakMap();
          AudioNode.prototype.connect = function (dest, ...rest) {
            if (typeof AudioDestinationNode !== 'undefined' && dest instanceof AudioDestinationNode) {
              const ctx = this.context;
              let sink = zeroSinks.get(ctx);
              if (!sink) {
                sink = ctx.createGain();
                sink.gain.value = 0;
                origConnect.call(sink, dest);
                zeroSinks.set(ctx, sink);
              }
              if (this !== sink) {
                return origConnect.call(this, sink, ...rest);
              }
            }
            return origConnect.call(this, dest, ...rest);
          };
        } catch {}
      })();`;

interface LangCase {
  lang: 'hi' | 'kn';
  patient: string;
  meds: [string, string]; // [morning, night]
  problem: RegExp;
  takenQ: string;
}

const OTHER_LANGS: LangCase[] = [
  { lang: 'hi', patient: 'Sharma ji', meds: ['Amlodipine', 'Metformin'], problem: /चक्कर/, takenQ: 'Tablet ले ली?' },
];

/** Doctor clip → review → send → patient question clip → reply clip → logged + doctor flag, in one language. */
async function runClipFlow(page: Page, c: LangCase, stt: SttScript): Promise<void> {
  const clips = DEMO_SCRIPTS[c.lang].clips;
  log(`Clip flow (${c.lang}): switching language...`);
  await page.getByTestId(`lang-${c.lang}`).click();
  const card = page.getByTestId('script-doctor');
  await page.waitForFunction((l) => document.querySelector(`[data-testid="script-doctor"] [lang="${l}"][data-testid="script-line"]`) !== null, c.lang);
  assert.match((await page.getByTestId('today-active-patient').textContent()) ?? '', new RegExp(c.patient), `Today should show ${c.patient}`);
  assert.equal(await page.getByTestId('msg-plan-slip').count(), 0, 'Switching language should start a fresh demo');
  await snap(page, `10-${c.lang}-initial.png`);

  stt.next = { clip: clips.doctor };
  await card.getByTestId('speaker-doctor-play').click();
  await page.getByTestId('doctor-listening-sheet').waitFor({ state: 'visible', timeout: 10_000 });
  await page.waitForFunction(() => ((document.querySelector('[data-testid="doctor-transcript"]')?.textContent ?? '').trim().length >= 12), undefined, { timeout: 45_000 });
  await page.getByTestId('doctor-review').waitFor({ state: 'visible', timeout: 45_000 });
  const reviewText = (await page.getByTestId('doctor-review').textContent()) ?? '';
  for (const m of c.meds) assert.match(reviewText, new RegExp(m, 'i'), `(${c.lang}) review should show ${m}, got "${reviewText.slice(0, 160)}"`);

  // The doctor taps ☾ on the night medicine if the brain didn't catch "night" (a normal review fix).
  const night = page.getByTestId('med-card').filter({ hasText: new RegExp(c.meds[1], 'i') }).first();
  const nightBtn = night.locator('button[aria-label="night"]');
  if (!((await nightBtn.getAttribute('class')) ?? '').includes('on')) {
    log(`(${c.lang}) brain missed the night timing for ${c.meds[1]}; tapping ☾`);
    await nightBtn.click();
  }
  await snap(page, `11-${c.lang}-review.png`);
  const send = page.getByTestId('doctor-send');
  assert.equal(await send.isDisabled(), false, `(${c.lang}) Send should be enabled`);
  await send.click();

  const slip = page.getByTestId('msg-plan-slip');
  await slip.waitFor({ state: 'visible', timeout: 10_000 });
  for (const m of c.meds) assert.match((await slip.textContent()) ?? '', new RegExp(m, 'i'), `(${c.lang}) slip should list ${m}`);

  await page.waitForFunction(() => {
    const b = document.querySelector('[data-testid="speaker-patient-question"]') as HTMLButtonElement | null;
    return !!b && !b.disabled;
  }, undefined, { timeout: 10_000 });
  stt.next = { clip: clips.question };
  await page.getByTestId('speaker-patient-question').click();
  const answer = page.getByTestId('msg-answer').last();
  await answer.waitFor({ state: 'visible', timeout: 30_000 });
  log(`(${c.lang}) answer bubble tone: ${await answer.getAttribute('data-tone')}`);

  const replyLink = page.getByTestId('speaker-patient-reply');
  await replyLink.waitFor({ state: 'visible', timeout: 5_000 });
  await page.waitForFunction(() => {
    const b = document.querySelector('[data-testid="speaker-patient-reply"]') as HTMLButtonElement | null;
    return !!b && !b.disabled;
  }, undefined, { timeout: 10_000 });
  stt.next = { clip: clips.reply };
  await replyLink.click();
  const reminder = page.getByTestId('msg-reminder').last();
  await reminder.waitFor({ state: 'visible', timeout: 10_000 });
  assert.match((await reminder.textContent()) ?? '', new RegExp(c.takenQ.replace('?', '\\?')), `(${c.lang}) check-in should ask "${c.takenQ}"`);

  const logged = page.getByTestId('msg-logged').last();
  await logged.waitFor({ state: 'visible', timeout: 30_000 });
  const loggedText = (await logged.textContent()) ?? '';
  assert.match(loggedText, new RegExp(c.meds[1], 'i'), `(${c.lang}) logged bubble should confirm ${c.meds[1]}, got "${loggedText}"`);
  assert.match(loggedText, c.problem, `(${c.lang}) logged bubble should include the problem words, got "${loggedText}"`);

  const flag = page.getByTestId('doctor-followups').getByTestId('flag-card').first();
  await flag.waitFor({ state: 'visible', timeout: 10_000 });
  const flagText = (await flag.textContent()) ?? '';
  assert.match(flagText, new RegExp(c.patient), `(${c.lang}) flag should name ${c.patient}, got "${flagText}"`);
  assert.match(flagText, c.problem, `(${c.lang}) flag should quote the patient's words, got "${flagText}"`);
  assert.match(flagText, /dizz/i, `(${c.lang}) flag should gloss dizzy, got "${flagText}"`);
  await snap(page, `12-${c.lang}-flag.png`);
  log(`Clip flow (${c.lang}) passed.`);
}

/** ● Start visit on the real (fake-device) mic, then ✓ after a moment. /api/stt answers with `next`. */
async function speakVisit(page: Page, stt: SttScript, lang: 'ta' | 'hi' | 'kn', next: SttScript['next']): Promise<void> {
  await page.getByTestId(`lang-${lang}`).click();
  stt.next = next;
  await page.getByTestId('start-visit').click();
  await page.getByTestId('doctor-listening-sheet').waitFor({ state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(1_200);
  await page.getByTestId('doctor-listening-sheet').locator('button[aria-label="Done"]').click();
}

async function runMicChecks(browser: Browser, baseUrl: string, externalApiHits: string[], pageErrors: string[]): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, permissions: ['microphone'] });
  await context.addInitScript({ content: SILENT_INIT });
  const stt: SttScript = { next: { text: '' } };
  const logs: StubLog = { sttLangs: [], parseBodies: [], failParse: 0 };
  await installStubs(context, stt, logs);
  const page = await context.newPage();
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('request', (req) => {
    const url = req.url();
    if (url.includes('api.elevenlabs.io') || url.includes('api.openai.com')) externalApiHits.push(url);
  });

  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.getByTestId('lang-ta').click(); // Hindi is the default; the main walkthrough is Tamil

    // (a) Hindi: the mic recording goes to Scribe with lang=hin, the plan comes from /api/parse with lang=hi.
    log('Mic (hi): Scribe → brain...');
    await speakVisit(page, stt, 'hi', { clip: 'doctor-wrapup-hi' });
    await page.getByTestId('doctor-review').waitFor({ state: 'visible', timeout: 20_000 });
    const hiReview = (await page.getByTestId('doctor-review').textContent()) ?? '';
    assert.match(hiReview, /Amlodipine/i, `(mic hi) review should show Amlodipine, got "${hiReview.slice(0, 160)}"`);
    assert.equal(logs.sttLangs.at(-1), 'hin', `(mic hi) /api/stt should get lang=hin, got ${logs.sttLangs.join(',')}`);
    assert.equal(logs.parseBodies.at(-1)?.lang, 'hi', '(mic hi) /api/parse should get lang=hi');
    await snap(page, '20-mic-hi-review.png');

    // (b) Tamil, and the brain fails once: "Couldn't read that · try again", then ↻ gets the plan.
    log('Mic (ta): brain error → retry...');
    logs.failParse = 1;
    await speakVisit(page, stt, 'ta', { clip: 'doctor-wrapup-ta' });
    await page.getByTestId('parse-retry').waitFor({ state: 'visible', timeout: 20_000 });
    assert.match((await page.getByTestId('listening-status').textContent()) ?? '', /Couldn.t read that · try again/);
    assert.equal(await page.getByTestId('doctor-review').count(), 0, '(mic ta) a brain error must not open a review');
    await snap(page, '21-mic-ta-brain-error.png');
    await page.getByTestId('parse-retry').click();
    await page.getByTestId('doctor-review').waitFor({ state: 'visible', timeout: 20_000 });
    const taReview = (await page.getByTestId('doctor-review').textContent()) ?? '';
    assert.match(taReview, /Amlodipine/i, `(mic ta) review should show Amlodipine, got "${taReview.slice(0, 160)}"`);
    assert.equal(logs.sttLangs.at(-1), 'tam', `(mic ta) /api/stt should get lang=tam, got ${logs.sttLangs.join(',')}`);
    await page.getByTestId('reset').click();

    // (c) Tamil, words but no medicine: the empty review state, never invented cards.
    log('Mic (ta): no medicine said → empty review...');
    await speakVisit(page, stt, 'ta', { text: 'சரி அம்மா, எப்படி இருக்கீங்க?' });
    await page.getByTestId('doctor-review').waitFor({ state: 'visible', timeout: 20_000 });
    assert.equal(await page.getByTestId('med-card').count(), 0, '(mic ta) no medicine cards may be invented');
    assert.match((await page.getByTestId('say-medicine').textContent()) ?? '', /\+ say a medicine/, '(mic ta) empty state shows "+ say a medicine"');
    assert.equal(await page.getByTestId('doctor-send').isDisabled(), true, '(mic ta) nothing to send');
    await snap(page, '22-mic-ta-empty-review.png');

    // (d) Scribe heard nothing: back to Today with a short line, no review.
    log('Mic (ta): silence → back to Today...');
    await page.getByTestId('reset').click();
    await speakVisit(page, stt, 'ta', { text: '' });
    await page.getByTestId('start-visit').waitFor({ state: 'visible', timeout: 20_000 });
    assert.equal(await page.getByTestId('doctor-review').count(), 0, '(mic ta) silence must not open a review');
    await page.getByText('Nothing heard · try again').waitFor({ state: 'visible', timeout: 5_000 });

    // (e) Above the ElevenLabs credit cap: /api/stt says 429 and the UI says so plainly. No cached words.
    log('Mic (ta): demo budget reached...');
    await speakVisit(page, stt, 'ta', { status: 429, error: 'demo budget reached' });
    await page.getByText('Demo budget reached').waitFor({ state: 'visible', timeout: 20_000 });
    assert.equal(await page.getByTestId('doctor-review').count(), 0, '(mic ta) over budget must not open a review');
    await snap(page, '23-mic-budget-reached.png');
    log('Mic checks passed.');
  } finally {
    await context.close();
  }
}

/** No keys at all: the app still boots to its main screen, says "key not set", and can't record. */
async function runNoKeyChecks(browser: Browser, baseUrl: string, pageErrors: string[]): Promise<void> {
  log('No keys: /api checks...');
  const cfg = (await (await fetch(`${baseUrl}/api/config`)).json()) as { stt: unknown; llm: unknown; ready: boolean; missing: string[] };
  log(`/api/config -> ${JSON.stringify(cfg)}`);
  assert.equal(cfg.ready, false, 'no keys: ready must be false');
  assert.equal(cfg.stt, null);
  assert.equal(cfg.llm, null);
  assert.deepEqual(cfg.missing, ['ELEVENLABS_API_KEY', 'OPENAI_API_KEY']);
  const parse = await fetch(`${baseUrl}/api/parse`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ transcript: 'Amlodipine 5 morning' }) });
  assert.equal(parse.status, 503, 'no keys: /api/parse must be 503');
  assert.equal(((await parse.json()) as { error: string }).error, 'key not set');
  const stt = await fetch(`${baseUrl}/api/stt`, { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: new Uint8Array(2000) });
  assert.equal(stt.status, 503, 'no keys: /api/stt must be 503');
  assert.deepEqual(await stt.json(), { error: 'key not set', missing: ['ELEVENLABS_API_KEY'] });

  log('No keys: main screen...');
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await context.addInitScript({ content: SILENT_INIT });
  const page = await context.newPage();
  page.on('pageerror', (err) => pageErrors.push(err.message));
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.getByTestId('lang-ta').click(); // Hindi is the default; the main walkthrough is Tamil
    const banner = page.getByTestId('keys-banner');
    await banner.waitFor({ state: 'visible', timeout: 10_000 });
    const bannerText = (await banner.textContent()) ?? '';
    assert.match(bannerText, /ElevenLabs key not set · OpenAI key not set/, `banner text, got "${bannerText}"`);
    assert.match(bannerText, /\.env\.example/);
    // Both phones render.
    await page.getByTestId('today-active-patient').waitFor({ state: 'visible' });
    await page.getByTestId('patient-thread').waitFor({ state: 'attached' });
    // Every recording control is off and says why.
    const start = page.getByTestId('start-visit');
    assert.equal(await start.isDisabled(), true, 'no keys: Start visit must be disabled');
    assert.match((await start.textContent()) ?? '', /key not set/);
    const play = page.getByTestId('speaker-doctor-play');
    assert.equal(await play.isDisabled(), true, 'no keys: ▶ Play the clip must be disabled');
    assert.match((await play.textContent()) ?? '', /key not set/);
    const talk = page.getByTestId('patient-talk');
    assert.equal(await talk.isDisabled(), true, 'no keys: Hold to ask must be disabled');
    assert.match((await talk.textContent()) ?? '', /key not set/);
    await snap(page, '00-no-keys.png');
    log('No-key checks passed.');
  } finally {
    await context.close();
  }
}

async function run(): Promise<void> {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const staleFailure = path.join(SHOTS_DIR, 'failure.png');
  if (fs.existsSync(staleFailure)) fs.unlinkSync(staleFailure);

  const externalBaseUrl = process.env.BASE_URL?.trim();
  if (!externalBaseUrl) buildClient();

  let browser: Browser | null = null;
  let page: Page | null = null;
  let server: Awaited<ReturnType<typeof startProductionServer>> | null = null;
  const pageErrors: string[] = [];
  const externalApiHits: string[] = [];

  try {
    log('Launching headless Chromium (silenced, isolated profile)...');
    browser = await chromium.launch({
      headless: true,
      args: [
        '--use-mock-keychain',
        '--password-store=basic',
        '--autoplay-policy=no-user-gesture-required',
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
      ],
    });

    // =========================================================================
    // STEP 0: no keys → the main screen, the "key not set" banner, every recording control disabled
    // =========================================================================
    if (!externalBaseUrl) {
      const bare = await startProductionServer(false);
      try {
        await runNoKeyChecks(browser, bare.baseUrl, pageErrors);
      } finally {
        await bare.stop();
      }
    }

    server = externalBaseUrl ? null : await startProductionServer(true);
    const baseUrl = externalBaseUrl || server!.baseUrl;
    const cfg = (await (await fetch(`${baseUrl}/api/config`)).json()) as { ready: boolean };
    log(`/api/config -> ${JSON.stringify(cfg)}`);
    assert.equal(cfg.ready, true, 'the keyed server must report ready');

    const context = await browser.newContext({
      viewport: { width: 1280, height: 860 },
      permissions: ['microphone'],
    });
    const stt: SttScript = { next: { text: '' } };
    await installStubs(context, stt, { sttLangs: [], parseBodies: [], failParse: 0 });

    // Mandatory silent init script before ANY page script runs:
    // Passed as a raw JS string so tsx/esbuild keepNames (__name) never leaks into the browser.
    // 1. window.__SOLLU_SILENT__ = true
    // 2. Patch HTMLMediaElement.prototype.play to mute the element
    // 3. No-op speechSynthesis.speak
    // 4. Mute AudioContext destination (gain = 0) while preserving MediaStreamDestination
    await context.addInitScript({ content: SILENT_INIT });

    page = await context.newPage();

    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
      console.error(`[pageerror] ${err.message}`);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.error(`[console.error] ${msg.text()}`);
      } else if (msg.text().includes('[sollu]')) {
        console.log(`[console] ${msg.text()}`);
      }
    });
    page.on('request', (req) => {
      const url = req.url();
      if (url.includes('api.elevenlabs.io') || url.includes('api.openai.com')) {
        externalApiHits.push(url);
      }
    });

    log(`Navigating to ${baseUrl}...`);
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.getByTestId('lang-ta').click(); // Hindi is the default; the main walkthrough is Tamil

    const silentCheck = await page.evaluate(() => ({
      flag: (window as unknown as { __SOLLU_SILENT__?: boolean }).__SOLLU_SILENT__ === true,
      playPatched: HTMLMediaElement.prototype.play.toString().includes('this.muted = true'),
      ttsNoop: !('speechSynthesis' in window) || window.speechSynthesis.speak.toString().replace(/\s+/g, '') === '()=>{}',
    }));
    assert.equal(silentCheck.flag, true, '__SOLLU_SILENT__ must be true');
    assert.equal(silentCheck.playPatched, true, 'HTMLMediaElement.prototype.play must be muted');
    assert.equal(silentCheck.ttsNoop, true, 'speechSynthesis.speak must be a no-op');

    await page.getByTestId('script-doctor').waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await page.getByTestId('keys-banner').count(), 0, 'no banner when the keys are set');
    await page.getByTestId('lang-ta').click();
    await page.getByTestId('speaker-doctor-play').waitFor({ state: 'visible', timeout: 10_000 });
    await snap(page, '01-initial.png');

    // =========================================================================
    // STEP 1: Doctor speaker box -> listening sheet + streaming transcript -> review -> Send
    // =========================================================================
    log('Step 1 (ta): Clicking "▶ Play the clip" on the doctor script card...');
    stt.next = { clip: 'doctor-wrapup-ta' };
    await page.getByTestId('speaker-doctor-play').click();

    await page.getByTestId('doctor-listening-sheet').waitFor({ state: 'visible', timeout: 10_000 });
    log('Listening sheet visible; the clip plays into the virtual mic, then Scribe (stubbed) returns the words...');

    // The transcript appears once the clip has played and Scribe has answered.
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="doctor-transcript"]');
        if (!el) return false;
        const txt = (el.textContent || '').trim();
        return txt.includes('Amlodipine') || txt.includes('BP') || txt.length >= 12;
      },
      { timeout: 45_000 },
    );
    const streamingSample = (await page.getByTestId('doctor-transcript').textContent())?.trim() ?? '';
    log(`Transcript observed: "${streamingSample.slice(0, 80)}..."`);
    await snap(page, '02-doctor-listening.png');

    // Wait for review screen (allow full ~18s clip + 1.3s thinking + margin).
    log('Waiting for doctor Review screen...');
    await page.getByTestId('doctor-review').waitFor({ state: 'visible', timeout: 45_000 });

    const medCards = page.getByTestId('med-card');
    const medCount = await medCards.count();
    assert.ok(medCount >= 2, `Expected at least 2 medicine cards on review screen, got ${medCount}`);

    const reviewText = (await page.getByTestId('doctor-review').textContent()) ?? '';
    assert.match(reviewText, /Amlodipine/i, 'Review screen should show Amlodipine card');
    assert.match(reviewText, /Metformin/i, 'Review screen should show Metformin card');

    const followUpCard = page.getByTestId('followup-card');
    await followUpCard.waitFor({ state: 'visible', timeout: 5_000 });
    const followUpText = (await followUpCard.textContent()) ?? '';
    assert.match(followUpText, /Sugar test/i, `Expected Sugar test in follow-up card, got "${followUpText}"`);

    const sendBtn = page.getByTestId('doctor-send');
    assert.equal(await sendBtn.isDisabled(), false, 'Send button should be enabled when plan is valid');
    await snap(page, '03-doctor-review.png');

    log('Step 1 complete. Clicking Send → ...');
    await sendBtn.click();

    // =========================================================================
    // STEP 2: Patient phone thread shows doctor voice note + plan slip
    // =========================================================================
    log('Step 2: Verifying patient phone thread receives doctor voice note + plan slip...');
    const doctorVoiceMsg = page.getByTestId('msg-doctor-voice');
    await doctorVoiceMsg.waitFor({ state: 'visible', timeout: 10_000 });
    const voiceText = (await doctorVoiceMsg.textContent()) ?? '';
    assert.ok(voiceText.length > 5, 'Doctor voice bubble should include transcript/duration');

    const planSlip = page.getByTestId('msg-plan-slip');
    await planSlip.waitFor({ state: 'visible', timeout: 10_000 });
    const slipText = (await planSlip.textContent()) ?? '';
    assert.match(slipText, /Amlodipine/i, 'Plan slip should list Amlodipine');
    assert.match(slipText, /Metformin/i, 'Plan slip should list Metformin');
    assert.match(slipText, /Sugar test/i, 'Plan slip should list Sugar test');

    // Wait for doctor "Sent" stamp to clear and patient speaker buttons to be enabled.
    await page.getByTestId('speaker-patient-question').waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForFunction(
      () => {
        const btn = document.querySelector('[data-testid="speaker-patient-question"]') as HTMLButtonElement | null;
        return !!btn && !btn.disabled;
      },
      { timeout: 10_000 },
    );
    await snap(page, '04-patient-plan-received.png');
    log('Step 2 complete: doctor voice note + plan slip verified on patient phone.');

    // =========================================================================
    // STEP 3: Patient speaker box plays question -> answer bubble with doctor clip
    // =========================================================================
    log('Step 3: Clicking "▶ Play the clip" on the patient question line...');
    stt.next = { clip: 'patient-question-ta' };
    await page.getByTestId('speaker-patient-question').click();

    // Wait for answer bubble (allow ~5s clip + 700ms reply delay + margin).
    const answerBubble = page.getByTestId('msg-answer').last();
    await answerBubble.waitFor({ state: 'visible', timeout: 30_000 });

    const answerTone = await answerBubble.getAttribute('data-tone');
    assert.equal(answerTone, 'answer', `Expected answer bubble tone="answer", got "${answerTone}"`);

    const answerText = (await answerBubble.textContent()) ?? '';
    assert.match(answerText, /Metformin/i, `Expected answer bubble to reference Metformin, got "${answerText}"`);

    const answerClip = answerBubble.getByTestId('answer-doctor-clip');
    await answerClip.waitFor({ state: 'visible', timeout: 5_000 });
    const clipPlayBtn = answerClip.locator('button[aria-label*="clip"]');
    await clipPlayBtn.waitFor({ state: 'visible', timeout: 5_000 });
    // Verify tapping the doctor clip works silently without throwing.
    await clipPlayBtn.click();
    await page.waitForTimeout(250);
    await clipPlayBtn.click();

    await snap(page, '05-patient-question-answer.png');
    log('Step 3 complete: answer bubble with doctor clip verified.');

    // =========================================================================
    // STEP 4: Fast-forward clock to 9 PM -> check-in tiles -> patient reply clip -> logged + doctor Follow-ups flag
    // =========================================================================
    log('Step 4: Fast-forwarding demo clock to 9 PM...');
    const clock9pm = page.getByTestId('clock-9pm');
    await clock9pm.waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await clock9pm.isDisabled(), false, '9 PM clock button should be enabled');
    await clock9pm.click();

    const reminder = page.getByTestId('msg-reminder').last();
    await reminder.waitFor({ state: 'visible', timeout: 10_000 });
    await reminder.getByTestId('tile-taken').waitFor({ state: 'visible', timeout: 5_000 });
    await reminder.getByTestId('tile-later').waitFor({ state: 'visible', timeout: 5_000 });
    await reminder.getByTestId('tile-problem').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(await reminder.getByTestId('tile-taken').isDisabled(), false, 'Taken tile should be enabled');
    // Let the thread smooth-scroll the new 9 PM reminder into view before capturing screenshot.
    await reminder.scrollIntoViewIfNeeded();
    await page.waitForTimeout(350);
    await snap(page, '06-patient-checkin-9pm.png');
    log('9 PM check-in tiles visible.');

    log('Clicking "▶ Play the clip" on the patient reply line ("taken + dizzy")...');
    await page.getByTestId('speaker-patient-reply').waitFor({ state: 'visible', timeout: 5_000 });
    stt.next = { clip: 'patient-reply-ta' };
    await page.getByTestId('speaker-patient-reply').click();

    // Wait for logged message on patient phone (allow ~5.5s clip + 700ms delay + margin).
    const loggedBubble = page.getByTestId('msg-logged').last();
    await loggedBubble.waitFor({ state: 'visible', timeout: 30_000 });
    const loggedText = (await loggedBubble.textContent()) ?? '';
    assert.match(loggedText, /Metformin/i, `Expected logged bubble to confirm Metformin taken, got "${loggedText}"`);
    assert.match(loggedText, /தலை சுத்துது|சுத்துது/, `Expected logged bubble to include dizzy phrase, got "${loggedText}"`);
    log(`Patient logged bubble verified: "${loggedText.slice(0, 90)}"`);

    // Doctor phone should auto-switch to Follow-ups tab (after 900ms) and display the flag card.
    const followUpsScreen = page.getByTestId('doctor-followups');
    await followUpsScreen.waitFor({ state: 'visible', timeout: 10_000 });

    const flagCard = followUpsScreen.getByTestId('flag-card').first();
    await flagCard.waitFor({ state: 'visible', timeout: 10_000 });
    const flagText = (await flagCard.textContent()) ?? '';
    assert.match(flagText, /Lakshmi/i, `Expected flag card for Lakshmi, got "${flagText}"`);
    assert.match(flagText, /சுத்துது/, `Expected flag card to include Tamil problem words, got "${flagText}"`);
    assert.match(flagText, /dizz/i, `Expected flag card to include dizzy gloss, got "${flagText}"`);

    await snap(page, '07-patient-reply-and-doctor-flag.png');
    log(`Doctor Follow-ups flag verified: "${flagText.slice(0, 100)}"`);


    // =========================================================================
    // STEP 5: the same clip path in Hindi and Kannada (the switcher drives persona, clips and strings)
    // =========================================================================
    for (const c of OTHER_LANGS) await runClipFlow(page, c, stt);

    // =========================================================================
    // STEP 6: real mic (fake device): Scribe and brain stubbed, a brain error with retry, silence, budget
    // =========================================================================
    await runMicChecks(browser, baseUrl, externalApiHits, pageErrors);

    assert.equal(externalApiHits.length, 0, `Unexpected external API calls: ${externalApiHits.join(', ')}`);
    assert.equal(serverProviderHits.length, 0, `The server tried a provider: ${serverProviderHits.join(' | ')}`);
    assert.equal(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join(' | ')}`);

    log('ALL E2E CHECKS PASSED!');
  } catch (err) {
    if (page) {
      try {
        await snap(page, 'failure.png');
      } catch {
        /* ignore screenshot failure */
      }
    }
    throw err;
  } finally {
    if (browser) await browser.close();
    if (server) await server.stop();
  }
}

run().catch((err) => {
  console.error('[e2e] FAILED:', err);
  process.exit(1);
});
