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
    await context.addInitScript({
      content: `(() => {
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
      })();`,
    });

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

    await page.getByTestId('speaker-doctor-play').waitFor({ state: 'visible', timeout: 10_000 });
    await snap(page, '01-initial.png');

    // =========================================================================
    // STEP 1: Doctor speaker box -> listening sheet + streaming transcript -> review -> Send
    // =========================================================================
    log('Step 1: Clicking "Play the doctor"...');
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
    log('Step 3: Clicking "Play the patient" (question)...');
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

    log('Clicking "Play the reply" ("taken + dizzy")...');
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
