// Silent end-to-end smoke test for the full Sollu two-phone demo.
// Runs with NO .env and NO API keys (cached transcripts + rule-based brain).
//
// Usage:
//   npx tsx scripts/e2e.ts
//   BASE_URL=http://localhost:3000 npx tsx scripts/e2e.ts

import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { DEMO_SCRIPTS } from '../src/shared/demoScripts';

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

async function startProductionServer(): Promise<{ baseUrl: string; stop: () => Promise<void> }> {
  log('Building client bundle (vite build)...');
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'build'], {
    cwd: ROOT,
    stdio: 'inherit',
  });

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  // Strip API keys so no real ElevenLabs / OpenAI calls can ever happen.
  const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ['ELEVENLABS_API_KEY', 'OPENAI_API_KEY', 'BRAIN', 'OPENAI_MODEL', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY']) {
    delete cleanEnv[k];
  }
  cleanEnv.NODE_ENV = 'production';
  cleanEnv.PORT = String(port);

  log(`Starting production server on ${baseUrl} (no keys)...`);
  const tsxBin = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
  const child: ChildProcess = spawn(tsxBin, ['src/server/index.ts'], {
    cwd: ROOT,
    env: cleanEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout?.on('data', (chunk) => {
    const s = chunk.toString().trim();
    if (s) console.log(`[server] ${s}`);
  });
  child.stderr?.on('data', (chunk) => {
    const s = chunk.toString().trim();
    if (s) console.error(`[server:err] ${s}`);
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
  { lang: 'kn', patient: 'Manjunath', meds: ['Telmisartan', 'Atorvastatin'], problem: /ಸುತ್ತು/, takenQ: 'ಮಾತ್ರೆ ತಗೊಂಡ್ರಾ?' },
];

/** Doctor clip → review → send → patient question clip → reply clip → logged + doctor flag, in one language. */
async function runClipFlow(page: Page, c: LangCase): Promise<void> {
  log(`Clip flow (${c.lang}): switching language...`);
  await page.getByTestId(`lang-${c.lang}`).click();
  const card = page.getByTestId('script-doctor');
  await page.waitForFunction((l) => document.querySelector(`[data-testid="script-doctor"] [lang="${l}"][data-testid="script-line"]`) !== null, c.lang);
  assert.match((await page.getByTestId('today-active-patient').textContent()) ?? '', new RegExp(c.patient), `Today should show ${c.patient}`);
  assert.equal(await page.getByTestId('msg-plan-slip').count(), 0, 'Switching language should start a fresh demo');
  await snap(page, `10-${c.lang}-initial.png`);

  await card.getByTestId('speaker-doctor-play').click();
  await page.getByTestId('doctor-listening-sheet').waitFor({ state: 'visible', timeout: 10_000 });
  await page.waitForFunction(() => ((document.querySelector('[data-testid="doctor-transcript"]')?.textContent ?? '').trim().length >= 12), undefined, { timeout: 25_000 });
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

/** A stand-in for the browser's SpeechRecognition: says window.__SR_TEXT once per start(). */
const FAKE_SPEECH = `(() => {
  class FakeSR {
    constructor() { this.lang = ''; this.continuous = false; this.interimResults = false; }
    start() {
      window.__srLangs = (window.__srLangs || []).concat(this.lang);
      const text = window.__SR_TEXT || '';
      setTimeout(() => {
        if (!text || !this.onresult) return;
        const alt = [{ transcript: text }];
        alt.isFinal = true;
        this.onresult({ resultIndex: 0, results: [alt] });
      }, 300);
    }
    stop() { setTimeout(() => this.onend && this.onend(), 10); }
    abort() {}
  }
  window.SpeechRecognition = FakeSR;
  window.webkitSpeechRecognition = FakeSR;
})();`;

/** ● Start visit on the real (fake-device) mic, then ✓ after a moment. */
async function speakVisit(page: Page, lang: 'ta' | 'hi' | 'kn', said: string): Promise<void> {
  await page.getByTestId(`lang-${lang}`).click();
  await page.evaluate((t) => ((window as unknown as { __SR_TEXT: string }).__SR_TEXT = t), said);
  await page.getByTestId('start-visit').click();
  await page.getByTestId('doctor-listening-sheet').waitFor({ state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(1_200);
  await page.getByTestId('doctor-listening-sheet').locator('button[aria-label="Done"]').click();
}

async function runMicChecks(browser: Browser, baseUrl: string, externalApiHits: string[], pageErrors: string[]): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, permissions: ['microphone'] });
  await context.addInitScript({ content: SILENT_INIT });
  await context.addInitScript({ content: FAKE_SPEECH });
  const page = await context.newPage();
  page.on('pageerror', (err) => pageErrors.push(err.message));
  const sttLangs: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (url.includes('api.elevenlabs.io') || url.includes('api.openai.com')) externalApiHits.push(url);
    if (url.includes('/api/stt')) sttLangs.push(new URL(url).searchParams.get('lang') ?? '');
  });
  const srLangs = () => page.evaluate(() => (window as unknown as { __srLangs?: string[] }).__srLangs ?? []);
  const parseBodies: { lang?: string }[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/api/parse')) parseBodies.push(JSON.parse(req.postData() ?? '{}'));
  });

  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });

    // (a) Hindi with a key: /api/stt answers like Scribe would (stubbed here; no real call).
    log('Mic (hi): stubbed Scribe response...');
    const hi = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/demo/transcripts/doctor-wrapup-hi.json'), 'utf8'));
    await page.route('**/api/stt**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: hi.text, words: hi.words, language: 'hin', provider: 'elevenlabs' }) }),
    );
    await speakVisit(page, 'hi', '');
    await page.getByTestId('doctor-review').waitFor({ state: 'visible', timeout: 20_000 });
    const hiReview = (await page.getByTestId('doctor-review').textContent()) ?? '';
    assert.match(hiReview, /Amlodipine/i, `(mic hi) review should show Amlodipine, got "${hiReview.slice(0, 160)}"`);
    assert.equal(sttLangs[sttLangs.length - 1], 'hin', `(mic hi) /api/stt should get lang=hin, got ${sttLangs.join(',')}`);
    assert.equal((await srLangs()).at(-1), 'hi-IN', '(mic hi) browser speech should run in hi-IN');
    assert.equal(parseBodies.at(-1)?.lang, 'hi', '(mic hi) /api/parse should get lang=hi');
    await snap(page, '20-mic-hi-review.png');
    await page.unroute('**/api/stt**');

    // (b) Kannada with no key: the server says 501 and browser speech (kn-IN) carries the words.
    log('Mic (kn): no key, browser speech fallback...');
    await speakVisit(page, 'kn', DEMO_SCRIPTS.kn.doctor);
    await page.getByTestId('doctor-review').waitFor({ state: 'visible', timeout: 20_000 });
    const knReview = (await page.getByTestId('doctor-review').textContent()) ?? '';
    assert.match(knReview, /Telmisartan/i, `(mic kn) review should show Telmisartan, got "${knReview.slice(0, 160)}"`);
    assert.equal(sttLangs[sttLangs.length - 1], 'kan', `(mic kn) /api/stt should get lang=kan, got ${sttLangs.join(',')}`);
    assert.equal((await srLangs()).at(-1), 'kn-IN', '(mic kn) browser speech should run in kn-IN');

    // (c) Tamil, words but no medicine: the empty review state, never mock cards.
    log('Mic (ta): no medicine said → empty review...');
    await speakVisit(page, 'ta', 'சரி அம்மா, எப்படி இருக்கீங்க?');
    await page.getByTestId('doctor-review').waitFor({ state: 'visible', timeout: 20_000 });
    assert.equal(await page.getByTestId('med-card').count(), 0, '(mic ta) no medicine cards may be invented');
    assert.match((await page.getByTestId('say-medicine').textContent()) ?? '', /\+ say a medicine/, '(mic ta) empty state shows "+ say a medicine"');
    assert.equal((await srLangs()).at(-1), 'ta-IN', '(mic ta) browser speech should run in ta-IN');
    assert.equal(await page.getByTestId('doctor-send').isDisabled(), true, '(mic ta) nothing to send');
    await snap(page, '21-mic-ta-empty-review.png');

    // (d) Nothing heard at all: back to Today with a short error, no review.
    log('Mic (ta): silence → back to Today...');
    await page.getByTestId('reset').click();
    await speakVisit(page, 'ta', '');
    await page.getByTestId('start-visit').waitFor({ state: 'visible', timeout: 20_000 });
    assert.equal(await page.getByTestId('doctor-review').count(), 0, '(mic ta) silence must not open a review');
    log('Mic checks passed.');
  } finally {
    await context.close();
  }
}

async function run(): Promise<void> {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const staleFailure = path.join(SHOTS_DIR, 'failure.png');
  if (fs.existsSync(staleFailure)) fs.unlinkSync(staleFailure);

  const externalBaseUrl = process.env.BASE_URL?.trim();
  const server = externalBaseUrl ? null : await startProductionServer();
  const baseUrl = externalBaseUrl || server!.baseUrl;

  let browser: Browser | null = null;
  let page: Page | null = null;
  const pageErrors: string[] = [];
  const externalApiHits: string[] = [];

  try {
    // Verify server config has no live STT/LLM keys when we own the server.
    const cfgRes = await fetch(`${baseUrl}/api/config`);
    assert.equal(cfgRes.ok, true, '/api/config must return 200');
    const cfg = (await cfgRes.json()) as { stt: string | null; llm: string | null };
    log(`/api/config -> ${JSON.stringify(cfg)}`);
    if (!externalBaseUrl) {
      assert.equal(cfg.stt, null, 'Expected stt=null without API keys');
      assert.equal(cfg.llm, null, 'Expected llm=null without API keys');
    }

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

    const context = await browser.newContext({
      viewport: { width: 1280, height: 860 },
      permissions: ['microphone'],
    });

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

    const silentCheck = await page.evaluate(() => ({
      flag: (window as unknown as { __SOLLU_SILENT__?: boolean }).__SOLLU_SILENT__ === true,
      playPatched: HTMLMediaElement.prototype.play.toString().includes('this.muted = true'),
      ttsNoop: !('speechSynthesis' in window) || window.speechSynthesis.speak.toString().replace(/\s+/g, '') === '()=>{}',
    }));
    assert.equal(silentCheck.flag, true, '__SOLLU_SILENT__ must be true');
    assert.equal(silentCheck.playPatched, true, 'HTMLMediaElement.prototype.play must be muted');
    assert.equal(silentCheck.ttsNoop, true, 'speechSynthesis.speak must be a no-op');

    await page.getByTestId('script-doctor').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByTestId('lang-ta').click();
    await page.getByTestId('speaker-doctor-play').waitFor({ state: 'visible', timeout: 10_000 });
    await snap(page, '01-initial.png');

    // =========================================================================
    // STEP 1: Doctor speaker box -> listening sheet + streaming transcript -> review -> Send
    // =========================================================================
    log('Step 1 (ta): Clicking "▶ Play the clip" on the doctor script card...');
    await page.getByTestId('speaker-doctor-play').click();

    await page.getByTestId('doctor-listening-sheet').waitFor({ state: 'visible', timeout: 10_000 });
    log('Listening sheet visible; waiting for streaming transcript words...');

    // Wait until streaming transcript displays real Tamil/English words (not empty).
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="doctor-transcript"]');
        if (!el) return false;
        const txt = (el.textContent || '').trim();
        return txt.includes('Amlodipine') || txt.includes('BP') || txt.length >= 12;
      },
      { timeout: 25_000 },
    );
    const streamingSample = (await page.getByTestId('doctor-transcript').textContent())?.trim() ?? '';
    log(`Streaming transcript observed: "${streamingSample.slice(0, 80)}..."`);
    await snap(page, '02-doctor-listening.png');

    // Wait for review screen (allow full ~18s clip + 6s stall watchdog + 1.3s thinking + margin).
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
    await page.getByTestId('speaker-patient-question').click();

    // Wait for answer bubble (allow ~5s clip + 6s stall watchdog + 700ms reply delay + margin).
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
    await page.getByTestId('speaker-patient-reply').click();

    // Wait for logged message on patient phone (allow ~5.5s clip + 6s stall watchdog + 700ms delay + margin).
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
    for (const c of OTHER_LANGS) await runClipFlow(page, c);

    // =========================================================================
    // STEP 6: real mic (fake device) with a stubbed Scribe response and with browser speech only
    // =========================================================================
    await runMicChecks(browser, baseUrl, externalApiHits, pageErrors);

    assert.equal(externalApiHits.length, 0, `Unexpected external API calls: ${externalApiHits.join(', ')}`);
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
