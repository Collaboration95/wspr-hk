// Record the Sollu demo video's screen track: drives the two-phone page with a visible cursor and an
// in-page camera, captures frames with the CDP screencast, and logs every event the assembly needs
// (narration slots, which demo clip played when and from where, camera moves).
//
// Silent by construction: __SOLLU_SILENT__, muted media, zero-gain Web Audio destination. Nothing
// reaches the speakers; the real audio is laid in afterwards by scripts/video/assemble.ts.
//
// The app needs both keys (ElevenLabs Scribe + OpenAI), so this is a live run: the keys from ENV_FILE
// (default: the main checkout's .env) go into the server process only, and every clip played costs one
// Scribe call plus one OpenAI call (5 + 5 per run). It stops at once if the keys are not set. The live
// responses are saved to rec/api.json (transcripts and plans; no keys), and each "Thinking" wait is
// marked (wait-start / wait-end) so the edit can speed it up and say so.
//
//   npm run build && npx tsx scripts/record-demo.ts                 # live: own server on a free port
//   npm run build && npx tsx scripts/record-demo.ts --rehearse      # stubbed APIs, dummy keys: costs nothing
//   npm run build && npx tsx scripts/record-demo.ts --no-keys       # still of the "key not set" banner
//
// Output: VIDEO_DIR/build/rec/{frames/*.jpg, frames.json, events.json, api.json} (rehearsal: build/rehearse/)
// and, with --no-keys, VIDEO_DIR/build/nokey.png
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium, type Locator, type Page } from 'playwright';
import { answerQuestion } from '../src/shared/answers';
import { DEMO_SCRIPTS } from '../src/shared/demoScripts';
import { classifyFollowUp } from '../src/shared/followup';
import { parsePlan } from '../src/shared/parser';
import type { Lang, Plan } from '../src/shared/types';
import { DEMO_LANG, ROOT, VIDEO_DIR, readEnvFile, readJson, voDurations, writeJson } from './video/common';

const MODE: 'live' | 'rehearse' | 'no-keys' = process.argv.includes('--rehearse') ? 'rehearse' : process.argv.includes('--no-keys') ? 'no-keys' : 'live';

const OUT = path.join(VIDEO_DIR, 'build', MODE === 'rehearse' ? 'rehearse' : 'rec');
const W = 1920;
const H = 1080;

const log = (m: string) => console.log(`[rec] ${m}`);
const now = () => Date.now() / 1000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ server (with the keys from .env)

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      if (!a || typeof a === 'string') return reject(new Error('no port'));
      s.close(() => resolve(a.port));
    });
  });
}

const KEY_NAMES = ['ELEVENLABS_API_KEY', 'OPENAI_API_KEY'];

/**
 * `npm start` (the production server, after `npm run build`) on a free port, in its own process group so
 * stop() ends exactly the processes this script started. Live: the keys from ENV_FILE are put into this
 * child's environment only. Rehearse: dummy keys (the page stubs the four endpoints). No-keys: none.
 */
async function startServer(): Promise<{ baseUrl: string; stop(): void }> {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port) };
  for (const k of [...KEY_NAMES, 'OPENAI_MODEL']) delete env[k];
  if (MODE === 'live') {
    const keys = readEnvFile([...KEY_NAMES, 'OPENAI_MODEL']);
    const missing = KEY_NAMES.filter((k) => !keys[k]);
    if (missing.length) throw new Error(`${missing.join(', ')} not in ENV_FILE`);
    Object.assign(env, keys);
  } else if (MODE === 'rehearse') {
    env.ELEVENLABS_API_KEY = 'rehearse-dummy-elevenlabs';
    env.OPENAI_API_KEY = 'rehearse-dummy-openai';
  }
  const child: ChildProcess = spawn('npm', ['start'], { cwd: ROOT, env, stdio: 'ignore', detached: true });
  const pid = child.pid!;
  log(`server pid ${pid} (process group) on port ${port}, ${MODE}`);
  const stop = () => {
    try {
      process.kill(-pid, 'SIGTERM'); // our own group only
    } catch {
      /* already gone */
    }
  };
  const baseUrl = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${baseUrl}/api/health`)).ok) return { baseUrl, stop };
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  stop();
  throw new Error('server did not start');
}

// ------------------------------------------------------------------ rehearsal stubs (no real calls)

/** Rehearsal only: the four provider-backed endpoints answered in the page from the clip fixtures, with live-like delays. */
async function installStubs(ctx: import('playwright').BrowserContext) {
  const FIX = path.join(ROOT, 'scripts/fixtures/transcripts');
  const json = (route: import('playwright').Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const asLang = (v: unknown): Lang | undefined => (v === 'ta' || v === 'hi' || v === 'kn' || v === 'en' ? v : undefined);
  let k = 0;
  await ctx.route('**/api/stt**', async (route) => {
    // keep what the app would have sent to Scribe, to check the virtual mic really carries the clip
    const wav = route.request().postDataBuffer();
    if (wav) fs.writeFileSync(path.join(OUT, `stt-${k++}-${pressedClip}.wav`), wav);
    await sleep(1500);
    const t = readJson<{ text: string; words: unknown[] }>(path.join(FIX, `${pressedClip}.json`));
    return json(route, { text: t.text, words: t.words, language: 'tam', provider: 'elevenlabs' });
  });
  await ctx.route('**/api/parse', async (route) => {
    await sleep(6000);
    const b = JSON.parse(route.request().postData() ?? '{}');
    return json(route, { ...parsePlan(b.transcript ?? '', b.words, asLang(b.lang)), provider: 'openai' });
  });
  await ctx.route('**/api/classify', async (route) => {
    await sleep(4000);
    const b = JSON.parse(route.request().postData() ?? '{}');
    return json(route, { ...classifyFollowUp(b.words ?? '', b.dose, asLang(b.lang)), provider: 'openai' });
  });
  await ctx.route('**/api/answer', async (route) => {
    await sleep(4000);
    const b = JSON.parse(route.request().postData() ?? '{}');
    return json(route, { ...answerQuestion(b.question ?? '', b.plan as Plan, asLang(b.lang)), provider: 'openai' });
  });
}

/** The demo clip fed in by the last press() (names the transcript and the rehearsal fixture). */
let pressedClip = '';
/** The language mix selected on the switcher. */
let curLang: keyof typeof DEMO_SCRIPTS = 'ta';

// ------------------------------------------------------------------ page-side helpers

const SILENT_INIT = `(() => {
  window.__SOLLU_SILENT__ = true;
  // A clip routed into Web Audio (the virtual mic) must not be muted, or Scribe hears silence; its only
  // output is the MediaStream (the app connects nothing else when silent, and destination links are zeroed below).
  try {
    const oms = AudioContext.prototype.createMediaElementSource;
    AudioContext.prototype.createMediaElementSource = function (el) { el.__routed = true; return oms.call(this, el); };
  } catch {}
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...a) {
    try { if (this.__routed) { this.muted = false; this.volume = 1; } else { this.muted = true; this.volume = 0; } } catch {}
    return origPlay.apply(this, a);
  };
  try { if (window.speechSynthesis) Object.defineProperty(window.speechSynthesis, 'speak', { configurable: true, writable: true, value: () => {} }); } catch {}
  try {
    const oc = AudioNode.prototype.connect; const sinks = new WeakMap();
    AudioNode.prototype.connect = function (d, ...r) {
      // an OfflineAudioContext renders to memory (the app resamples recordings with one): never zero that
      if (typeof AudioDestinationNode !== 'undefined' && d instanceof AudioDestinationNode && !(this.context instanceof OfflineAudioContext)) {
        let s = sinks.get(this.context);
        if (!s) { s = this.context.createGain(); s.gain.value = 0; oc.call(s, d); sinks.set(this.context, s); }
        if (this !== s) return oc.call(this, s, ...r);
      }
      return oc.call(this, d, ...r);
    };
  } catch {}
})();`;

// Logs every media playback (start time, source, offset, rate, end) so the assembly can lay the real
// file in at that moment; maps blob: URLs to their byte size (the app re-wraps demo clips as blobs).
const AUDIO_HOOKS = `(() => {
  const ev = (window.__audioEvents = []);
  window.__playing = 0;
  // The app replays its own recording of a clip (a blob: WAV); note which demo clip was last fed in when it was made.
  const origin = (window.__blobOrigin = {});
  let lastDemo = '';
  const oc = URL.createObjectURL;
  URL.createObjectURL = function (o) { const u = oc.call(URL, o); origin[u] = lastDemo; return u; };
  const op = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...a) {
    const el = this;
    if (!el.__hooked) {
      el.__hooked = true;
      el.addEventListener('playing', () => { window.__lastEl = el; el.__id = (window.__aid = (window.__aid || 0) + 1); window.__playing++; el.__on = true;
        const src = el.currentSrc || el.src; const m = src.match(/\\/demo\\/audio\\/([^/?#.]+)/); if (m) lastDemo = m[1];
        ev.push({ kind: 'start', id: el.__id, t: Date.now() / 1000, src, origin: m ? m[1] : origin[src], at: el.currentTime, rate: el.playbackRate }); });
      const end = (why) => () => { if (!el.__on) return; el.__on = false; window.__playing--;
        ev.push({ kind: 'end', id: el.__id, why, t: Date.now() / 1000, at: el.currentTime }); };
      el.addEventListener('pause', end('pause'));
      el.addEventListener('ended', end('ended'));
      el.addEventListener('emptied', end('emptied'));
    }
    return op.apply(this, a);
  };
})();`;

// A drawn cursor (fixed, outside <body>) and a camera (a CSS transform on <body>).
const STAGE = `(() => {
  const css = document.createElement('style');
  css.textContent = \`
    html { background: #f6eee0; overflow: hidden; }
    body { transform-origin: 0 0; transition: transform 1100ms cubic-bezier(.45,0,.25,1); will-change: transform; }
    #__cur { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none; width: 30px; height: 30px;
      transform: translate(-100px, -100px); filter: drop-shadow(0 2px 3px rgba(0,0,0,.35)); }
    #__ring { position: fixed; z-index: 2147483646; pointer-events: none; width: 44px; height: 44px; margin: -22px 0 0 -22px;
      border-radius: 50%; border: 3px solid rgba(214,84,48,.85); opacity: 0; transform: scale(.4); }
    #__ring.go { animation: ring 520ms ease-out; }
    @keyframes ring { 0% { opacity: .95; transform: scale(.35); } 100% { opacity: 0; transform: scale(1.25); } }
  \`;
  const add = () => {
    document.head.appendChild(css);
    const c = document.createElement('div');
    c.id = '__cur';
    c.innerHTML = '<svg viewBox="0 0 24 24" width="30" height="30"><path d="M4 2.5 L4 19.5 L8.6 15.3 L11.6 22 L14.6 20.7 L11.7 14.1 L18 14.1 Z" fill="#1b1714" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    const r = document.createElement('div');
    r.id = '__ring';
    document.documentElement.appendChild(c);
    document.documentElement.appendChild(r);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add); else add();
  let pos = { x: -100, y: -100 };
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  window.__cursorTo = (x, y, ms) => new Promise((done) => {
    const c = document.getElementById('__cur');
    const from = { ...pos };
    const bend = (Math.hypot(x - from.x, y - from.y) || 1) * 0.12;
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / ms), e = ease(k);
      const nx = from.x + (x - from.x) * e - Math.sin(Math.PI * e) * bend * 0.3;
      const ny = from.y + (y - from.y) * e - Math.sin(Math.PI * e) * bend;
      pos = { x: nx, y: ny };
      c.style.transform = 'translate(' + (nx - 4) + 'px,' + (ny - 3) + 'px)';
      if (k < 1) requestAnimationFrame(step); else { pos = { x, y }; done(); }
    };
    requestAnimationFrame(step);
  });
  window.__cursorClick = () => {
    const r = document.getElementById('__ring');
    r.style.left = pos.x + 'px'; r.style.top = pos.y + 'px';
    r.classList.remove('go'); void r.offsetWidth; r.classList.add('go');
  };
  window.__focus = (which) => {
    const p = document.querySelector('main > .order-2'), d = document.querySelector('main > .order-3');
    for (const [el, on] of [[p, which !== 'doctor'], [d, which !== 'patient']]) {
      if (el) el.style.visibility = on ? 'visible' : 'hidden';
    }
  };
  window.__pageRect = (el) => {
    const r = el.getBoundingClientRect();
    const m = new DOMMatrix(getComputedStyle(document.body).transform === 'none' ? undefined : getComputedStyle(document.body).transform).inverse();
    const a = m.transformPoint(new DOMPoint(r.left, r.top)), b = m.transformPoint(new DOMPoint(r.right, r.bottom));
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  };
  window.__camera = (shot) => {
    const W = window.innerWidth, H = window.innerHeight;
    if (!shot) { document.body.style.transform = 'none'; return; }
    if (shot.who) window.__focus(shot.who); // one phone on screen: switch with the cut
    const s = shot.s;
    let tx = W / 2 - shot.cx * s, ty = H / 2 - shot.cy * s;
    tx = Math.min(0, Math.max(W - W * s, tx)); ty = Math.min(0, Math.max(H - H * s, ty));
    document.body.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')';
  };
})();`;

// ------------------------------------------------------------------ recorder

interface Ev { t: number; type: string; [k: string]: unknown }
const events: Ev[] = [];
const mark = (type: string, extra: Record<string, unknown> = {}) => {
  events.push({ t: now(), type, ...extra });
  log(`${type} ${JSON.stringify(extra)}`);
};

type Rect = { x: number; y: number; w: number; h: number };
type Shot = { cx: number; cy: number; s: number; who?: 'patient' | 'doctor' };
const shots: Record<string, Shot> = {};

// The script cards beside the phones are demo scaffolding ("read this line"); the video hides them and
// presses the app's own buttons, while the matching card link feeds the clip in as the virtual mic.
const STAGE_CSS = `
  [data-testid="script-doctor"], [data-testid="script-patient"] { display: none !important; }
  main > div:has([data-testid="script-doctor"]), main > div:has([data-testid="script-patient"]) { display: none !important; }
  /* video only: one phone at a time, no stage chrome (labels, the demo clock bar, other languages' patients) */
  main section > .label { display: none !important; }
  main > .order-2 section > div:nth-child(3) { visibility: hidden !important; }
  .plist:not([data-testid="today-active-patient"]) { display: none !important; }
  body { transition: none !important; }
`;

async function measure(page: Page) {
  const rect = (b: { x: number; y: number; width: number; height: number } | null): Rect => ({ x: b!.x, y: b!.y, w: b!.width, h: b!.height });
  const phones = page.locator('main section > div:nth-child(2)');
  const pCol = rect(await phones.nth(0).boundingBox());
  const dCol = rect(await phones.nth(1).boundingBox());
  // Video: one whole phone on screen at a time, centred and as large as the frame allows (no crops).
  const full = (r: Rect, who: 'patient' | 'doctor'): Shot => ({ cx: r.x + r.w / 2, cy: r.y + r.h / 2, s: Math.min((H - 40) / r.h, 1.6), who });
  shots.doctor = full(dCol, 'doctor');
  shots.review = shots.doctor;
  shots.followups = shots.doctor;
  shots.patient = full(pCol, 'patient');
  shots.phones = shots.doctor;
  log(`shots ${JSON.stringify(shots)}`);
}

const focus = (page: Page, which: 'patient' | 'doctor' | null) =>
  page.evaluate((w) => (window as unknown as { __focus(w: string | null): void }).__focus(w), which);

/** A close shot on one element (in page coordinates, whatever the camera is doing now). */
async function closeOn(page: Page, loc: Locator, s: number, name: string) {
  // Video: no close-ups; the whole phone that holds the element stays on screen.
  const inPatient = await loc.evaluate((el) => !!el.closest('main > .order-2'));
  void s;
  shots[name] = inPatient ? shots.patient : shots.doctor;
}

/** While the doctor talks: the waveform sheet, with the transcript area above it where Scribe's words land. */
async function listeningShot(page: Page) {
  await closeOn(page, page.getByTestId('doctor-listening-sheet'), 1.55, 'listening');
}

/** On-screen English caption with no audio of its own (e.g. a Tamil chat bubble). */
const caption = (who: string, text: string, dur: number) => mark('caption', { who, text, dur });

let camShot = 'wide';
async function camera(page: Page, shot: keyof typeof shots | 'wide', settle = 1200) {
  if (shot === camShot) return;
  camShot = shot;
  mark('camera', { shot, busy: 1.15 });
  await page.evaluate((r) => (window as unknown as { __camera(r: Shot | null): void }).__camera(r), shot === 'wide' ? null : shots[shot]);
  await sleep(settle);
}

async function cursorTo(page: Page, x: number, y: number, ms = 750) {
  events.push({ t: now(), type: 'move', busy: ms / 1000 + 0.1 });
  await page.evaluate(([a, b, c]) => (window as unknown as { __cursorTo(x: number, y: number, ms: number): Promise<void> }).__cursorTo(a, b, c), [x, y, ms] as const);
}

/** Move the drawn cursor to an element like a hand would, pause, click. */
async function click(page: Page, loc: Locator, label: string, opts: { ms?: number; dwell?: number } = {}) {
  await loc.waitFor({ state: 'visible', timeout: 30_000 });
  const b = (await loc.boundingBox())!;
  const x = b.x + Math.min(b.width / 2, 60 + b.width * 0.1), y = b.y + b.height / 2;
  if (x < 0 || y < 0 || x > W || y > H) throw new Error(`${label} is off-camera at ${x.toFixed(0)},${y.toFixed(0)}`);
  await cursorTo(page, x, y, opts.ms ?? 750);
  await sleep(opts.dwell ?? 220);
  await page.evaluate(() => (window as unknown as { __cursorClick(): void }).__cursorClick());
  mark('click', { label });
  await page.mouse.click(x, y);
}

/** Press an in-app voice button (Start visit / Hold to ask) while the hidden script-card link feeds the clip. */
async function press(page: Page, loc: Locator, feedTestId: string, label: string) {
  await loc.waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction((id) => {
    const b = document.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement | null;
    return !!b && !b.disabled;
  }, feedTestId);
  const b = (await loc.boundingBox())!;
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  if (x < 0 || y < 0 || x > W || y > H) throw new Error(`${label} is off-camera at ${x.toFixed(0)},${y.toFixed(0)}`);
  await cursorTo(page, x, y, 750);
  await sleep(220);
  await page.evaluate(() => (window as unknown as { __cursorClick(): void }).__cursorClick());
  mark('click', { label });
  const kind = feedTestId.includes('doctor') ? 'doctor' : feedTestId.includes('question') ? 'question' : 'reply';
  pressedClip = DEMO_SCRIPTS[curLang].clips[kind];
  await page.evaluate((id) => (document.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement).click(), feedTestId);
}

/** Park the cursor somewhere it hides nothing. */
const park = (page: Page, x: number, y: number) => cursorTo(page, x, y, 650);

async function audioIdle(page: Page, quietMs = 500, timeout = 40_000) {
  const t0 = Date.now();
  let quietSince = 0;
  while (Date.now() - t0 < timeout) {
    const n = await page.evaluate(() => (window as unknown as { __playing: number }).__playing);
    if (n <= 0) {
      if (!quietSince) quietSince = Date.now();
      if (Date.now() - quietSince >= quietMs) return;
    } else quietSince = 0;
    await sleep(80);
  }
  throw new Error('audio never went idle');
}

async function waitAudioStart(page: Page, timeout = 15_000) {
  const before = await page.evaluate(() => (window as unknown as { __audioEvents: unknown[] }).__audioEvents.length);
  await page.waitForFunction((n) => (window as unknown as { __audioEvents: { kind: string }[] }).__audioEvents.slice(n).some((e) => e.kind === 'start'), before, { timeout });
}

/** Narration slot: the assembly lays VO <id> here; the screen keeps running for its length. */
async function say(id: string, vo: Record<string, number>, after = 350) {
  if (!(id in vo)) throw new Error(`no narration line "${id}"`);
  mark('vo', { id, dur: vo[id] });
  await sleep(Math.max(0, vo[id] * 1000 + after));
}

/** Every provider-backed call the page made, with its live response (transcripts and plans only). */
const api: { path: string; status: number; ms: number; clip?: string; body: unknown }[] = [];
const sttWords = (clip: string) =>
  (api.filter((a) => a.path === '/api/stt' && a.clip === clip).pop()?.body as { words?: { text: string; start: number; end: number }[] } | undefined)?.words ?? [];

/**
 * After a clip: "Thinking" until `done` shows. A narration slot may already be running; the wait is
 * marked (wait-start/-end) so the edit can speed it up and label it. With `words`, the transcript's
 * arrival splits it: Scribe's part, then the transcript held on screen at real speed, then OpenAI's part.
 */
async function thinkWait(page: Page, done: Locator, words?: Locator) {
  if (await done.isVisible().catch(() => false)) return; // already there (the narration slot covered the wait)
  if (words && !(await words.isVisible().catch(() => false))) {
    mark('wait-start', { what: 'Scribe' });
    await words.waitFor({ state: 'visible', timeout: 60_000 });
    mark('wait-end');
  }
  if (words) await sleep(2200); // the transcript, on screen at real speed
  if (!(await done.isVisible().catch(() => false))) {
    mark('wait-start', { what: words ? 'OpenAI' : 'Scribe + OpenAI' });
    await done.waitFor({ state: 'visible', timeout: 60_000 });
    mark('wait-end');
  }
}

async function launch() {
  const browser = await chromium.launch({
    headless: true,
    // --mute-audio: the browser's output is muted as well (the Web Audio graph and the virtual mic still run)
    args: ['--use-mock-keychain', '--password-store=basic', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars', '--mute-audio'],
  });
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await ctx.addInitScript({ content: SILENT_INIT });
  await ctx.addInitScript({ content: AUDIO_HOOKS });
  await ctx.addInitScript({ content: STAGE });
  return { browser, ctx };
}

/** A still of the app started without keys: the "key not set" banner and the disabled Start visit. */
async function noKeyShot(baseUrl: string) {
  const { browser, ctx } = await launch();
  const page = await ctx.newPage();
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.getByTestId('lang-ta').click();
  await page.addStyleTag({ content: STAGE_CSS });
  await page.getByTestId('keys-banner').waitFor({ state: 'visible', timeout: 10_000 });
  await sleep(600);
  const out = path.join(VIDEO_DIR, 'build', 'nokey.png');
  await page.screenshot({ path: out });
  log(`banner: ${await page.getByTestId('keys-banner').innerText()} → ${out}`);
  await browser.close();
}

async function main() {
  const server = process.env.BASE_URL ? null : await startServer();
  const baseUrl = process.env.BASE_URL ?? server!.baseUrl;
  try {
    const cfg = await (await fetch(`${baseUrl}/api/config`)).json();
    log(`server ${baseUrl} config ${JSON.stringify(cfg)}`);
    if (MODE === 'no-keys') {
      if (cfg.ready) throw new Error('--no-keys: the server has keys');
      return await noKeyShot(baseUrl);
    }
    if (!cfg.ready) throw new Error(`keys not set (${(cfg.missing ?? []).join(', ')}): add them to .env and run again`);
    await record(baseUrl);
  } finally {
    server?.stop();
  }
}

async function record(baseUrl: string) {
  const vo = voDurations();
  fs.rmSync(OUT, { recursive: true, force: true, maxRetries: 5 });
  fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });

  const { browser, ctx } = await launch();
  if (MODE === 'rehearse') await installStubs(ctx);
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (/api\.(elevenlabs|openai)\.(io|com)/.test(r.url())) errors.push(`external call ${r.url()}`);
  });
  const sent = new Map<import('playwright').Request, { t: number; clip: string }>();
  page.on('request', (r) => {
    if (/\/api\/(stt|parse|classify|answer)/.test(r.url())) sent.set(r, { t: Date.now(), clip: pressedClip });
  });
  page.on('response', async (res) => {
    const m = res.url().match(/\/api\/(stt|parse|classify|answer)/);
    if (!m) return;
    const s = sent.get(res.request());
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      /* not json */
    }
    if (m[1] === 'stt' && body && typeof body === 'object') delete (body as Record<string, unknown>).audio; // keep it small
    api.push({ path: `/api/${m[1]}`, status: res.status(), ms: s ? Date.now() - s.t : 0, clip: s?.clip, body });
    log(`${m[1]} ${res.status()} ${s ? Date.now() - s.t : '?'} ms (${s?.clip})`);
  });

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.getByTestId(`lang-${DEMO_LANG}`).click();
  curLang = DEMO_LANG;
  await page.getByTestId('speaker-doctor-play').waitFor({ state: 'attached' });
  await page.addStyleTag({ content: STAGE_CSS });
  await sleep(300);
  await measure(page);
  await page.evaluate((r) => (window as unknown as { __camera(r: Shot | null): void }).__camera(r), shots.review);
  camShot = 'review';
  await focus(page, 'doctor');
  await sleep(600);

  // Screencast: frames arrive on change; each is held until the next one.
  const cdp = await ctx.newCDPSession(page);
  const frames: { f: string; t: number }[] = [];
  let n = 0;
  cdp.on('Page.screencastFrame', (fr) => {
    const f = `${String(n++).padStart(6, '0')}.jpg`;
    fs.writeFileSync(path.join(OUT, 'frames', f), Buffer.from(fr.data, 'base64'));
    frames.push({ f, t: fr.metadata.timestamp ?? now() });
    void cdp.send('Page.screencastFrameAck', { sessionId: fr.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
  await sleep(400);
  mark('rec-start');

  try {
    // ---- doctor talks (the shot opens on the doctor's phone)
    await park(page, 1500, 900);
    await say('listen', vo, -700);
    await press(page, page.getByTestId('start-visit'), 'speaker-doctor-play', 'Start visit (doctor speaks)');
    await waitAudioStart(page);
    await park(page, 1560, 1010);
    await listeningShot(page);
    await camera(page, 'listening', 0);
    await audioIdle(page, 250, 60_000); // the clip has played: now Scribe, then OpenAI
    await say('scribe', vo, 150);
    await thinkWait(page, page.getByTestId('doctor-review'), page.getByTestId('doctor-transcript').locator('span').first());
    await sleep(300);
    await camera(page, 'review', 500);
    mark('review-visible');

    // ---- review: one tap that sticks (Amlodipine 30 → 60 days), then Send
    const amlo = page.getByTestId('med-card').filter({ hasText: /Amlodipine/i }).first();
    const sayReview = say('review', vo, -450);
    await sleep(Math.max(0, vo.review * 1000 - 4600));
    await closeOn(page, amlo, 2.3, 'amlo');
    await camera(page, 'amlo', 1150);
    await click(page, amlo.locator('button.tp', { hasText: /^\d+d$/ }), 'Amlodipine 30d → 60d');
    await sleep(900);
    await camera(page, 'review', 0);
    await sayReview;
    await click(page, page.getByTestId('doctor-send'), 'Send', { ms: 600 });
    void park(page, 120, 1000);

    // ---- patient receives; tap one slip line to hear the doctor
    await camera(page, 'patient', 0);
    await focus(page, 'patient');
    const slip = page.getByTestId('msg-plan-slip');
    await slip.waitFor({ state: 'visible', timeout: 15_000 });
    await sleep(500);
    await closeOn(page, slip, 2.0, 'slip');
    await camera(page, 'slip', 0);
    await say('sent', vo, -650);
    await click(page, slip.locator('.medline').first().locator('button').first(), 'slip line: Amlodipine clip');
    await waitAudioStart(page);
    await park(page, 120, 1000);
    await audioIdle(page, 300);
    await camera(page, 'patient', 0);

    // ---- patient asks by voice
    await say('ask', vo, -600);
    await press(page, page.locator('.inbar button.talk'), 'speaker-patient-question', 'Hold to ask (patient speaks)');
    await waitAudioStart(page);
    await audioIdle(page, 250);
    await park(page, 120, 1000);
    const ans = page.getByTestId('msg-answer').last();
    await thinkWait(page, ans);
    await sleep(400);
    await closeOn(page, ans, 2.0, 'answer');
    await camera(page, 'answer', 0);
    await say('answer', vo, -650);
    await click(page, ans.getByTestId('answer-doctor-clip').locator('button[aria-label*="clip"]').first(), 'answer: doctor clip');
    await waitAudioStart(page);
    await park(page, 120, 1000);
    await audioIdle(page, 300);
    await camera(page, 'patient', 0);

    // ---- 9 PM check-in (its doctor clip was already heard twice: stopped at once), then her voice reply
    await say('checkin', vo, -650);
    await page.getByTestId('clock-9pm').evaluate((b) => (b as HTMLButtonElement).click()); // the demo clock bar is off screen
    mark('click', { label: '» 9 PM' });
    await page.getByTestId('msg-reminder').last().waitFor({ state: 'visible', timeout: 15_000 });
    await park(page, 120, 1000);
    await waitAudioStart(page, 6000);
    await page.evaluate(() => (window as unknown as { __lastEl?: HTMLMediaElement }).__lastEl?.pause());
    caption('Sollu · 9 PM', 'Night tablet, Metformin, after food. Did you take it?', 1.9);
    await sleep(800);
    await press(page, page.locator('.inbar button.talk'), 'speaker-patient-reply', 'Or just say it (patient replies)');
    await waitAudioStart(page);
    await audioIdle(page, 250);
    await thinkWait(page, page.getByTestId('msg-logged').last());
    await park(page, 1500, 1000); // a beat on "taken" in her chat before the doctor's side
    const flag = page.getByTestId('doctor-followups').getByTestId('flag-card').first();
    await flag.waitFor({ state: 'attached', timeout: 15_000 }); // the doctor's phone is off screen until the cut

    // ---- the doctor's Follow-ups: only the problem, in her voice
    await focus(page, 'doctor');
    await camera(page, 'followups', 0);
    await say('flag', vo, -650);
    await click(page, flag.locator('button').first(), `flag: ${DEMO_SCRIPTS[DEMO_LANG].patient.name} clip`);
    await waitAudioStart(page);
    // Play only the problem words ("கொஞ்சம் தலை சுத்துது" / "थोड़ा चक्कर आ रहा है"), found in Scribe's live word times for the reply.
    const rw = sttWords(`patient-reply-${DEMO_LANG}`);
    const pw = rw.find((w) => /கொஞ்ச|थोड़ा|थोडा/.test(w.text)) ?? rw[Math.min(4, rw.length - 1)];
    const seek = pw ? Math.max(0, pw.start - 0.15) : 3.85;
    mark('flag-seek', { seek });
    await page.evaluate((t) => {
      const el = (window as unknown as { __lastEl?: HTMLMediaElement }).__lastEl;
      if (!el) return;
      el.pause();
      el.currentTime = t;
      void el.play();
    }, seek);
    await park(page, 1500, 1000);
    await audioIdle(page, 300);
    await sleep(700);

    // ---- optional (--langs, Tamil run only): Hindi and Kannada: the switch, the rest of each clip and its wait are cut ("skip"); a burst of the voice and the plan stay
    if (process.argv.includes('--langs')) {
    await camera(page, 'review', 0);
    await say('langs', vo, 250);
    const LANGS = [
      ['hi', 'Hindi + English', 'Sharma ji', 'OK Sharma ji, this BP tablet…'],
      ['kn', 'Kannada + English', 'Manjunath', 'OK sir, this BP tablet…'],
    ] as const;
    for (const [l, label, who, said] of LANGS) {
      mark('skip-start');
      await page.evaluate((id) => (document.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement).click(), `lang-${l}`);
      curLang = l;
      await sleep(400);
      await page.evaluate(() => (document.querySelector('[data-testid="tab-today"]') as HTMLButtonElement | null)?.click());
      await page.evaluate((r) => (window as unknown as { __camera(r: Shot | null): void }).__camera(r), shots.review);
      camShot = 'review';
      await focus(page, 'doctor');
      await park(page, 1500, 1000);
      await sleep(1300);
      mark('skip-end');
      await press(page, page.getByTestId('start-visit'), 'speaker-doctor-play', `Start visit · ${who}`);
      await waitAudioStart(page);
      await listeningShot(page);
      camShot = '';
      await camera(page, 'listening', 0);
      caption(`${label} · generated voice`, said, 2.7);
      await sleep(2700);
      mark('skip-start');
      await page.getByTestId('doctor-review').waitFor({ state: 'visible', timeout: 90_000 });
      await audioIdle(page, 250);
      await page.evaluate((r) => (window as unknown as { __camera(r: Shot | null): void }).__camera(r), shots.review);
      camShot = 'review';
      await sleep(1300);
      mark('skip-end');
      const meds = (await page.getByTestId('med-card').allInnerTexts()).map((t) => t.split('\n')[0].trim());
      mark('plan', { lang: l, meds });
      caption(label, `${who}'s plan: ${meds.join(', ')}`, 2.4);
      await sleep(2400);
    }
    }
    mark('rec-end');
  } finally {
    await sleep(300);
    await cdp.send('Page.stopScreencast').catch(() => {});
    const audio = await page.evaluate(() => (window as unknown as { __audioEvents: unknown[] }).__audioEvents);
    writeJson(path.join(OUT, 'frames.json'), frames);
    writeJson(path.join(OUT, 'events.json'), { mode: MODE, shots, events, audio, errors, viewport: { W, H } });
    writeJson(path.join(OUT, 'api.json'), api);
    await browser.close();
  }
  const count = (p: string) => api.filter((a) => a.path === p).length;
  log(`API calls: stt ${count('/api/stt')}, parse ${count('/api/parse')}, answer ${count('/api/answer')}, classify ${count('/api/classify')} (${MODE})`);
  if (errors.length) log(`page errors: ${errors.join(' | ')}`);
  log(`${frames.length} frames, ${events.length} events → ${OUT}`);
}

main().catch((e) => {
  console.error('[rec] FAILED', e);
  process.exit(1);
});
