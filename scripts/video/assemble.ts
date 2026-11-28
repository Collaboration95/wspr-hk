// Assemble the demo video from the screen recording (scripts/record-demo.ts), the narration
// (scripts/video/tts.ts), the app's real demo clips and the deck slides.
//
//  - the real clip audio at the logged play times (slices of the doctor's recording included);
//  - narration only in its logged slots, which the recorder keeps clear of clips (checked here);
//  - each source levelled to -18 LUFS, then the mix two-pass loudnorm'd to -16 LUFS / -1.5 dBTP;
//  - English lower-thirds while Tamil plays; slides for the open and close; hard cuts, no music;
//  - each live "Thinking" wait (Scribe, OpenAI) sped up to a short beat, labelled on screen with its real length;
//  - the close: the last slide, a still of the app run without keys ("key not set"), the last slide again.
//
//   npx tsx scripts/video/assemble.ts [--out sollu-demo.mp4] [--rec rec]    (--rec rehearse: a stubbed dry run)
// Writes VIDEO_DIR/<out> and VIDEO_DIR/build/timeline.json.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { renderCards } from './cards';
import { CAPTIONS, SPEAKER } from './captions';
import { ROOT, VIDEO_DIR, VO_DIR, duration, readJson, sh, writeJson } from './common';

const BUILD = path.join(VIDEO_DIR, 'build');
const REC = path.join(BUILD, process.argv.includes('--rec') ? process.argv[process.argv.indexOf('--rec') + 1] : 'rec');
const CARDS = path.join(BUILD, 'cards');
const card = (name: string) => path.join(CARDS, `${name}.png`);
const AUDIO = path.join(ROOT, 'public/demo/audio');
const TRANSCRIPTS = path.join(ROOT, 'scripts/fixtures/transcripts');
const outName = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : 'sollu-demo.mp4';
const FPS = 30;

// ---- edit decisions ---------------------------------------------------------------------------
// The opening and closing are the video's own cards (scripts/video/cards.ts), not deck slides.
const INTRO = [
  { card: 'title', hold: 4.0 },
  { card: 'problem', hold: 0 }, // held until the problem line ends + tail
];
const INTRO_VO = { id: 'problem', at: 0.6, tail: 0.8 };
const REC_HEAD = 0.2; // seconds after rec-start where the app shot begins
/** The close: each part is an image held for lead + its narration + tail (or `hold` with none). */
const NOKEY = path.join(BUILD, 'nokey.png');
// The no-key still, cropped so the banner reads, then the close card ends the video.
const OUTRO: { img: string; vo?: string; lead: number; tail: number; hold?: number; crop?: string }[] = [
  { img: NOKEY, vo: 'nokey', lead: 0.3, tail: 0.6, crop: '820:461:262:48' },
  { img: card('close'), vo: 'close', lead: 0.3, tail: 1.3 },
];
/** A live wait is shown in this long (or its real length if shorter), with a corner label. */
const WAIT_SHOWN = 1.4;
/** Narration lines rewritten shorter than their recorded slot end where the slot ended (keeps sync with the taps). */
const ALIGN_END = new Set(['review']);
/** Freeze-frames for reading time: at a recorded event (+ at s), the frame is held `extra` s longer. */
const HOLDS: { match: (e: Ev, i: number, all: Ev[]) => boolean; at: number; extra: number; caption?: { who: string; text: string; dur: number } }[] = [
  // the 9 PM check-in card, with its caption
  { match: (e) => e.type === 'caption' && e.who === 'Sollu · 9 PM', at: 0.3, extra: 1.3 },
  // the Hindi and Kannada plans: long enough to read the cards
  { match: (e) => e.type === 'caption' && e.who === 'Hindi + English', at: 0.4, extra: 1.2 },
  { match: (e) => e.type === 'caption' && e.who === 'Kannada + English', at: 0.4, extra: 1.2 },
  // Sollu's reply after her voice reply (Tamil on screen): what it says
  {
    match: (e, i, all) => e.type === 'wait-end' && all.slice(0, i).reverse().find((x) => x.type === 'click')?.label?.startsWith('Or just say it') === true,
    at: 0.25,
    extra: 1.0,
    caption: { who: 'Sollu', text: 'Metformin taken. Dr. Priya has been told. If it gets worse, call right away.', dur: 2.2 },
  },
];
/** Trim silent stretches in the app recording longer than this, keeping KEEP seconds each side. */
const MAX_GAP = Number(process.env.MAX_GAP ?? 0.8);
const KEEP = 0.35;

// ---- inputs -----------------------------------------------------------------------------------
interface Ev { t: number; type: string; id?: string; dur?: number; shot?: string; label?: string; busy?: number; who?: string; text?: string }
interface AEv { kind: 'start' | 'end'; id: number; t: number; src?: string; origin?: string; at: number; rate?: number }
const rec = readJson<{ mode?: string; events: Ev[]; audio: AEv[]; errors: string[] }>(path.join(REC, 'events.json'));
if (rec.mode === 'rehearse' && outName === 'sollu-demo.mp4') throw new Error('a rehearsal (stubbed APIs) cannot be the final cut: pass --out');
const api = fs.existsSync(path.join(REC, 'api.json')) ? readJson<{ path: string; clip?: string; ms?: number; body: { words?: { text: string; start: number }[] } }[]>(path.join(REC, 'api.json')) : [];
const frames = readJson<{ f: string; t: number }[]>(path.join(REC, 'frames.json'));
if (rec.errors.length) throw new Error(`recording had page errors: ${rec.errors.join(' | ')}`);
const t0 = rec.events.find((e) => e.type === 'rec-start')!.t + REC_HEAD;
const tEnd = rec.events.find((e) => e.type === 'rec-end')!.t;

// The app plays a demo clip into the virtual mic, then replays its own recording of it (a blob: WAV).
// A replay is laid in from the source clip at the same words: the recording starts `lag` seconds before
// the clip in it, measured from Scribe's live word times against the clip's reference transcript.
const sources = new Map(fs.readdirSync(AUDIO).map((f) => [f.replace(/\.\w+$/, ''), f]));
const lagOf = new Map<string, number>();
function lag(name: string): number {
  if (lagOf.has(name)) return lagOf.get(name)!;
  const live = api.filter((a) => a.path === '/api/stt' && a.clip === name).pop()?.body.words ?? [];
  const ref = readJson<{ words: { text: string; start: number }[] }>(path.join(TRANSCRIPTS, `${name}.json`)).words;
  const d: number[] = [];
  let j = 0;
  for (const w of live) {
    const k = ref.findIndex((r, i) => i >= j && r.text === w.text);
    if (k >= 0) { d.push(w.start - ref[k].start); j = k + 1; }
  }
  d.sort((a, b) => a - b);
  const v = d.length ? d[Math.floor(d.length / 2)] : 0;
  console.log(`[assemble] ${name}: recording lag ${v.toFixed(3)} s (${d.length} matched words)`);
  lagOf.set(name, v);
  return v;
}
const clipName = (a: AEv): { file: string; shift: number } => {
  const name = a.origin;
  const f = name ? sources.get(name) : undefined;
  if (!f) throw new Error(`cannot map audio ${a.src} (origin ${name})`);
  return { file: f, shift: a.src?.startsWith('blob:') ? lag(name!) : 0 };
};

interface Piece { kind: 'vo' | 'clip'; file: string; name: string; at: number; dur: number; offset: number; recT?: number }
const pieces: Piece[] = [];
for (const e of rec.events.filter((x) => x.type === 'vo')) {
  const dur = duration(path.join(VO_DIR, `${e.id}.mp3`));
  const at = ALIGN_END.has(e.id!) ? e.t + Math.max(0, e.dur! - dur) : e.t;
  pieces.push({ kind: 'vo', file: path.join(VO_DIR, `${e.id}.mp3`), name: e.id!, at, dur, offset: 0 });
}
for (const s of rec.audio.filter((a) => a.kind === 'start')) {
  const end = rec.audio.find((a) => a.kind === 'end' && a.id === s.id);
  const { file: f, shift } = clipName(s);
  const rate = s.rate ?? 1;
  const full = duration(path.join(AUDIO, f));
  let at = s.t, offset = Math.max(0, s.at - shift);
  let dur = Math.min(full - offset, ((end?.t ?? tEnd) - s.t) * rate);
  // Skip the silent lead-in and tail around the spoken words (by the clip's word timings).
  const name = f.replace(/\.\w+$/, '');
  const tr = path.join(TRANSCRIPTS, `${name}.json`);
  if (fs.existsSync(tr)) {
    const words = readJson<{ words: { start: number; end: number }[] }>(tr).words;
    const first = words.find((w) => w.end > offset + 0.05);
    const lead = first ? Math.max(0, first.start - offset - 0.25) : 0;
    at += lead / rate; offset += lead; dur -= lead;
    const last = [...words].reverse().find((w) => w.start < offset + dur);
    if (last) dur = Math.min(dur, last.end + 0.35 - offset);
  }
  if (dur < 0.5) continue; // a clip stopped at once (the 9 PM check-in) is not heard
  pieces.push({ kind: 'clip', file: path.join(AUDIO, f), name, at, dur, offset });
}
// Forced cuts: stretches the recorder marked "skip" (a clip and its wait, run only for its result).
const skips: [number, number][] = [];
{
  let open: number | null = null; // a second skip-start before skip-end extends the open skip
  for (const e of rec.events) {
    if (e.type === 'skip-start' && open === null) open = e.t;
    if (e.type === 'skip-end' && open !== null) { skips.push([open, e.t]); open = null; }
  }
}
const inSkip = (t: number) => skips.some(([a, b]) => t > a && t < b);
// Live waits ("Thinking" while Scribe and OpenAI work), shown sped up.
const waits: { a: number; b: number; what: string }[] = [];
{
  let open: Ev | null = null;
  for (const e of rec.events) {
    if (e.type === 'wait-start') open = e;
    if (e.type === 'wait-end' && open) {
      if (!inSkip(open.t) && e.t - open.t > WAIT_SHOWN + 0.3) waits.push({ a: open.t, b: e.t, what: (open as Ev & { what?: string }).what ?? 'live' });
      open = null;
    }
  }
}
for (let i = pieces.length - 1; i >= 0; i--) {
  const p = pieces[i];
  if (inSkip(p.at)) { pieces.splice(i, 1); continue; }
  // a clip that runs into a skip is heard only up to it
  const sk = skips.find(([a]) => a > p.at && a < p.at + p.dur);
  if (sk) p.dur = sk[0] - p.at - 0.05;
}
pieces.sort((a, b) => a.at - b.at);

// ---- dead-air cuts in the recording -----------------------------------------------------------
// Audio and on-screen motion (cursor moves, camera moves) are never cut.
// narration may run over a sped-up wait (it is placed, not stretched); a real clip may not
for (const w of waits) for (const p of pieces.filter((x) => x.kind === 'clip'))
  if (Math.min(w.b, p.at + p.dur) - Math.max(w.a, p.at) > 0.05) throw new Error(`audio ${p.name} plays inside a sped-up wait`);
const busy = [
  ...pieces.map((p) => [p.at, p.at + p.dur] as const),
  ...waits.map((w) => [w.a, w.b] as const),
  ...HOLDS.map((h) => { const e = rec.events.find((x, j, all) => h.match(x, j, all))!; return [e.t + h.at - 0.3, e.t + h.at + 0.4] as const; }),
  ...rec.events.filter((e) => e.busy && !inSkip(e.t)).map((e) => [e.t, e.t + e.busy!] as const),
  // a caption on screen is reading time
  ...rec.events.filter((e) => e.type === 'caption').map((e) => [e.t, e.t + e.dur!] as const),
].sort((a, b) => a[0] - b[0]);
const cuts: [number, number][] = [];
let cursor = t0;
for (const [a, b] of [...busy, [tEnd, tEnd] as const]) {
  if (a - cursor > MAX_GAP) cuts.push([cursor + KEEP, a - KEEP]);
  cursor = Math.max(cursor, b);
}
for (const sk of skips) cuts.push(sk);
cuts.sort((a, b) => a[0] - b[0]);
for (let i = cuts.length - 1; i > 0; i--) if (cuts[i][0] <= cuts[i - 1][1]) { cuts[i - 1][1] = Math.max(cuts[i - 1][1], cuts[i][1]); cuts.splice(i, 1); }
// Time warp: cuts keep nothing, a wait keeps WAIT_SHOWN of its length (frames play faster).
const holds = HOLDS.flatMap((h) => {
  const i = rec.events.findIndex((e, j, all) => h.match(e, j, all));
  if (i < 0) throw new Error('a hold matched no event');
  const t = rec.events[i].t + h.at;
  if (pieces.some((p) => t > p.at && t < p.at + p.dur)) throw new Error('a hold falls inside audio');
  return [{ ...h, t }];
});
// a hold stretches 0.1 s of recording to 0.1 + extra s (that frame stays on screen)
const warps = [
  ...cuts.map(([a, b]) => ({ a, b, k: 0 })),
  ...waits.map((w) => ({ a: w.a, b: w.b, k: WAIT_SHOWN / (w.b - w.a) })),
  ...holds.map((h) => ({ a: h.t, b: h.t + 0.1, k: (0.1 + h.extra) / 0.1 })),
];
const removedBefore = (t: number) => warps.reduce((s, { a, b, k }) => s + (1 - k) * Math.max(0, Math.min(t, b) - a), 0);

// ---- output timeline --------------------------------------------------------------------------
const introVoDur = duration(path.join(VO_DIR, `${INTRO_VO.id}.mp3`));
const introLen = INTRO_VO.at + introVoDur + INTRO_VO.tail;
INTRO[1].hold = introLen - INTRO[0].hold;
const A = introLen; // output time where the app shot starts
const appLen = tEnd - t0 - removedBefore(tEnd);
const recToOut = (t: number) => A + (t - t0) - removedBefore(t);
const outroParts = OUTRO.map((o) => ({ ...o, voDur: o.vo ? duration(path.join(VO_DIR, `${o.vo}.mp3`)) : 0 }))
  .map((o) => ({ ...o, len: o.hold ?? o.lead + o.voDur + o.tail }));
const outroLen = outroParts.reduce((s, o) => s + o.len, 0);
const total = A + appLen + outroLen;
const outroAt = (i: number) => A + appLen + outroParts.slice(0, i).reduce((s, o) => s + o.len, 0);

interface Placed { kind: string; name: string; file: string; out: number; dur: number; offset: number }
const placed: Placed[] = [{ kind: 'vo', name: INTRO_VO.id, file: path.join(VO_DIR, `${INTRO_VO.id}.mp3`), out: INTRO_VO.at, dur: introVoDur, offset: 0 }];
for (const p of pieces) placed.push({ kind: p.kind, name: p.name, file: p.file, out: recToOut(p.at), dur: p.dur, offset: p.offset });
outroParts.forEach((o, i) => {
  if (o.vo) placed.push({ kind: 'vo', name: o.vo, file: path.join(VO_DIR, `${o.vo}.mp3`), out: outroAt(i) + o.lead, dur: o.voDur, offset: 0 });
});

// No narration may overlap a clip.
const vos = placed.filter((p) => p.kind === 'vo');
const clips = placed.filter((p) => p.kind === 'clip');
for (const v of vos) for (const c of clips) {
  const o = Math.min(v.out + v.dur, c.out + c.dur) - Math.max(v.out, c.out);
  if (o > 0.05) throw new Error(`narration "${v.name}" overlaps clip ${c.name} by ${o.toFixed(2)} s`);
}
// …nor another narration line (a rewritten line may be longer than its recorded slot).
for (const [i, v] of vos.entries()) for (const w of vos.slice(i + 1)) {
  const o = Math.min(v.out + v.dur, w.out + w.dur) - Math.max(v.out, w.out);
  if (o > 0.05) throw new Error(`narration "${v.name}" overlaps narration "${w.name}" by ${o.toFixed(2)} s`);
}

// ---- captions ---------------------------------------------------------------------------------
interface Cap { text: string; who: string; from: number; to: number; png: string; corner?: boolean }
const caps: Cap[] = [];
for (const c of clips) {
  const groups = CAPTIONS[c.name];
  if (!groups) continue;
  const words = readJson<{ words: { start: number; end: number }[] }>(path.join(TRANSCRIPTS, `${c.name}.json`)).words;
  const lo = c.offset, hi = c.offset + c.dur;
  const vis = groups.filter((g) => words[g.to].end > lo + 0.1 && words[g.from].start < hi - 0.1);
  vis.forEach((g, i) => {
    const s = Math.max(lo, words[g.from].start - 0.25);
    const next = vis[i + 1] ? Math.max(lo, words[vis[i + 1].from].start - 0.25) : hi + 0.6;
    const e = Math.min(next, words[g.to].end + 1.2, hi + 0.6);
    caps.push({ text: g.text, who: SPEAKER[c.name] ?? '', from: c.out + (s - lo), to: c.out + (e - lo), png: '' });
  });
}

for (const e of rec.events.filter((x) => x.type === 'caption')) {
  const extra = holds.filter((h) => h.t >= e.t && h.t <= e.t + e.dur!).reduce((s, h) => s + h.extra, 0);
  const who = e.who === 'Sollu · 9 PM' ? '9 PM message' : e.who!; // a text message (plus the doctor's clip), not a synthetic voice
  caps.push({ who, text: e.text!, from: recToOut(e.t), to: recToOut(e.t) + e.dur! + extra, png: '' });
}
for (const h of holds) if (h.caption) caps.push({ ...h.caption, from: recToOut(h.t - 0.05), to: recToOut(h.t - 0.05) + h.caption.dur, png: '' });
// Honest labels: a live wait that ran in real time (under narration), and each hard cut of a live run.
const merged = new Set<(typeof waits)[number]>();
for (const w of waits) {
  const prev = pieces.filter((p) => p.kind === 'clip' && p.at + p.dur <= w.a).pop();
  const from = prev ? prev.at + prev.dur + 0.3 : w.a;
  if (prev && w.a - from > 1.5 && !pieces.some((p) => p.kind === 'clip' && p.at > from && p.at < w.a)) {
    // Scribe's own time comes from the live response; the rest of the stretch is OpenAI, also at real speed
    const ms = api.filter((x) => x.path === '/api/stt' && x.clip === prev.name).pop() as { ms?: number } | undefined;
    const sttEnd = ms?.ms ? prev.at + prev.dur + ms.ms / 1000 : w.a;
    const mid = Math.min(w.a, Math.max(from + 1.2, sttEnd));
    caps.push({ who: 'Live wait', text: `Scribe · ${((ms?.ms ?? 0) / 1000).toFixed(1)} s, real time`, from: recToOut(from), to: recToOut(mid) - 0.05, png: '', corner: true });
    if (w.a - mid > 1) {
      // one label for the whole OpenAI wait: its real length, and how much of it is sped up
      const pms = (api.filter((x) => x.path === '/api/parse' && x.clip === prev.name).pop() as { ms?: number } | undefined)?.ms;
      const real = pms ? pms / 1000 : w.b - mid;
      caps.push({ who: 'Live wait', text: `OpenAI · ${real.toFixed(1)} s, last ${(w.b - w.a).toFixed(1)} s sped up`, from: recToOut(mid), to: recToOut(w.b) + 0.15, png: '', corner: true });
      merged.add(w);
    }
  }
}
for (const [a, b] of skips) if (b - a > 5) caps.push({ who: 'Cut', text: `${(b - a).toFixed(0)} s`, from: recToOut(a) + 0.05, to: recToOut(a) + 2.3, png: '', corner: true });
// never two bottom captions at once: a caption ends where the next begins
{
  const bottom = caps.filter((c) => !c.corner).sort((x, y) => x.from - y.from);
  for (let i = 0; i + 1 < bottom.length; i++) bottom[i].to = Math.min(bottom[i].to, bottom[i + 1].from);
}
for (const w of waits.filter((x) => !merged.has(x)))
  caps.push({ who: 'Live wait', text: `${w.what} · ${(w.b - w.a).toFixed(1)} s, sped up`, from: recToOut(w.a), to: recToOut(w.b) + 0.15, png: '', corner: true });

async function renderCaptions() {
  const dir = path.join(BUILD, 'captions');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ headless: true, args: ['--use-mock-keychain', '--password-store=basic'] });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await renderCards(page, CARDS);
  await page.setContent(`<!doctype html><html><head>
    <link href="https://fonts.googleapis.com/css2?family=Figtree:wght@500;600&display=swap" rel="stylesheet">
    <style>html,body{margin:0;background:transparent}
    .wrap{position:fixed;left:0;right:0;bottom:56px;display:flex;justify-content:center}
    .pill{display:flex;align-items:baseline;gap:16px;max-width:1400px;padding:16px 30px 18px;border-radius:999px;
      background:rgba(24,19,16,.74);color:#fff;font:500 38px/1.2 Figtree,system-ui,sans-serif;letter-spacing:.005em}
    .who{font:600 22px/1 Figtree,system-ui,sans-serif;color:rgba(255,255,255,.62);text-transform:uppercase;letter-spacing:.08em;white-space:nowrap}
    .corner{top:40px;bottom:auto;right:48px;left:auto}.corner .pill{font-size:28px;padding:12px 24px 13px;gap:12px}.corner .who{font-size:18px}
    </style></head><body><div class="wrap"><div class="pill"><span class="who"></span><span class="t"></span></div></div></body></html>`);
  await page.evaluate(() => document.fonts.ready);
  for (const [i, c] of caps.entries()) {
    await page.evaluate(([who, t, corner]) => {
      document.querySelector('.who')!.textContent = who;
      document.querySelector('.t')!.textContent = t;
      document.querySelector('.wrap')!.className = corner ? 'wrap corner' : 'wrap';
    }, [c.who, c.text, c.corner ? '1' : ''] as const);
    c.png = path.join(dir, `cap${i}.png`);
    await page.screenshot({ path: c.png, omitBackground: true });
  }
  await browser.close();
}

// ---- loudness ---------------------------------------------------------------------------------
function lufs(file: string, offset = 0, dur?: number): number {
  const args = ['-hide_banner', '-nostats', '-ss', String(offset), ...(dur ? ['-t', String(dur)] : []), '-i', file, '-af', 'ebur128', '-f', 'null', '-'];
  const out = spawnSync('ffmpeg', args, { encoding: 'utf8' }).stderr;
  const m = [...out.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop();
  return m ? Number(m[1]) : -23;
}

// ---- render -----------------------------------------------------------------------------------
async function main() {
  fs.mkdirSync(BUILD, { recursive: true });
  await renderCaptions();

  // 1. App shot: frames → CFR video, minus cuts.
  const list: string[] = [];
  for (let i = 0; i < frames.length; i++) {
    const a = frames[i].t, b = frames[i + 1]?.t ?? tEnd;
    if (b <= t0 || a >= tEnd) continue;
    // the frame's hold through the time warp (cuts: 0, sped-up waits: shorter)
    const x = Math.max(a, t0), y = Math.min(b, tEnd);
    const held = y - x - (removedBefore(y) - removedBefore(x));
    if (held <= 1e-4) continue;
    list.push(`file '${path.join(REC, 'frames', frames[i].f)}'`, `duration ${held.toFixed(5)}`);
  }
  list.push(list[list.length - 2]); // concat demuxer needs the last file twice
  fs.writeFileSync(path.join(BUILD, 'frames.txt'), list.join('\n') + '\n');
  const app = path.join(BUILD, 'app.mp4');
  sh('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(BUILD, 'frames.txt'),
    '-vf', `fps=${FPS},scale=1920:1080:flags=lanczos,format=yuv420p`, '-t', appLen.toFixed(3),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '14', app]);

  // 2. Video: intro slides + app + outro slide, captions overlaid.
  const vIn: string[] = [];
  const slideIn = (c: string, len: number) => vIn.push('-loop', '1', '-framerate', String(FPS), '-t', len.toFixed(3), '-i', card(c));
  slideIn(INTRO[0].card, INTRO[0].hold);
  slideIn(INTRO[1].card, INTRO[1].hold);
  vIn.push('-i', app);
  for (const o of outroParts) vIn.push('-loop', '1', '-framerate', String(FPS), '-t', o.len.toFixed(3), '-i', o.img);
  const nV = 3 + outroParts.length;
  const capBase = nV;
  for (const c of caps) vIn.push('-i', c.png);
  let fc = '';
  for (let i = 0; i < nV; i++) {
    const o = outroParts[i - 3];
    // the no-key still: framed a little closer on the banner and the disabled buttons
    const crop = o?.crop ? `crop=${o.crop},` : '';
    fc += `[${i}:v]${crop}scale=1920:1080,fps=${FPS},format=yuv420p,setsar=1[v${i}];`;
  }
  fc += `${Array.from({ length: nV }, (_, i) => `[v${i}]`).join('')}concat=n=${nV}:v=1:a=0[base0];`;
  caps.forEach((c, i) => {
    fc += `[base${i}][${capBase + i}:v]overlay=0:0:enable='between(t,${c.from.toFixed(3)},${c.to.toFixed(3)})'[base${i + 1}];`;
  });
  fc += `[base${caps.length}]fade=t=in:st=0:d=0.5,fade=t=out:st=${(total - 0.7).toFixed(3)}:d=0.7[vout]`;

  // 3. Audio: every piece levelled, delayed into place, mixed.
  const aIn: string[] = [];
  let afc = '';
  placed.forEach((p, i) => {
    aIn.push('-i', p.file);
    const gain = -18 - lufs(p.file, p.offset, p.dur);
    const k = nV + caps.length + i;
    afc += `[${k}:a]atrim=start=${p.offset.toFixed(3)}:duration=${p.dur.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,` +
      `afade=t=in:d=0.02,afade=t=out:st=${Math.max(0, p.dur - 0.25).toFixed(3)}:d=0.25,volume=${gain.toFixed(2)}dB,adelay=${Math.round(p.out * 1000)}:all=1[a${i}];`;
  });
  afc += `${placed.map((_, i) => `[a${i}]`).join('')}amix=inputs=${placed.length}:normalize=0:duration=longest,apad,atrim=duration=${total.toFixed(3)}[mix]`;

  const preMov = path.join(BUILD, 'pre.mov');
  sh('ffmpeg', ['-v', 'error', '-y', ...vIn, ...aIn, '-filter_complex', fc + ';' + afc, '-map', '[vout]', '-map', '[mix]',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', '-t', total.toFixed(3), preMov]);

  // 4. Two-pass loudnorm to -16 LUFS.
  const meas = spawnSync('ffmpeg', ['-hide_banner', '-i', preMov, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const j = JSON.parse(meas.slice(meas.lastIndexOf('{'), meas.lastIndexOf('}') + 1));
  const ln = `loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=${j.input_i}:measured_TP=${j.input_tp}:measured_LRA=${j.input_lra}:measured_thresh=${j.input_thresh}:offset=${j.target_offset}:linear=true`;
  const out = path.join(VIDEO_DIR, outName);
  sh('ffmpeg', ['-v', 'error', '-y', '-i', preMov, '-c:v', 'copy', '-af', `${ln},aresample=48000`, '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out]);

  // 5. Timeline for review.
  const shots: { at: number; what: string }[] = [
    { at: 0, what: 'card: title (mascot, "Sollu", "No more missed doses.")' },
    { at: INTRO[0].hold, what: 'card: problem (the spoken plan in the clinic; a slip at home)' },
    { at: A, what: 'app' },
  ];
  for (const e of rec.events) {
    if (e.t < t0 || e.t > tEnd) continue;
    if (e.type === 'camera') shots.push({ at: recToOut(e.t), what: `camera → ${e.shot}` });
    if (e.type === 'click') shots.push({ at: recToOut(e.t), what: `click: ${e.label}` });
  }
  outroParts.forEach((o, i) => shots.push({ at: outroAt(i), what: o.img === NOKEY ? `still: app started without keys (${o.vo ? 'banner "key not set"' : 'disabled "key not set" buttons'})` : 'card: close (ElevenLabs Scribe · OpenAI gpt-5-mini · run line)' }));
  for (const w of waits) shots.push({ at: recToOut(w.a), what: `SPEED-UP: live ${w.what} wait, ${(w.b - w.a).toFixed(1)} s shown in ${WAIT_SHOWN} s (${((w.b - w.a) / WAIT_SHOWN).toFixed(1)}×), labelled` });
  for (const h of holds) shots.push({ at: recToOut(h.t), what: `HOLD: frame frozen ${h.extra} s for reading time` });
  for (const [a, b] of skips) shots.push({ at: recToOut(a), what: `CUT: ${(b - a).toFixed(1)} s removed (language switch, rest of the clip and its live wait)` });
  const narration = readJson<{ lines: Record<string, string> }>(path.join(VIDEO_DIR, 'narration.json')).lines;
  writeJson(path.join(BUILD, 'timeline.json'), {
    total, cuts: cuts.map(([a, b]) => [recToOut(a), b - a]), waits: waits.map((w) => ({ at: recToOut(w.a), real: w.b - w.a, shown: WAIT_SHOWN, what: w.what })),
    audio: placed.map((p) => ({ at: +p.out.toFixed(2), end: +(p.out + p.dur).toFixed(2), kind: p.kind, name: p.name, text: p.kind === 'vo' ? narration[p.name] : undefined, from: p.kind === 'clip' ? +p.offset.toFixed(2) : undefined })),
    captions: caps.map((c) => ({ at: +c.from.toFixed(2), end: +c.to.toFixed(2), who: c.who, text: c.text })),
    shots: shots.sort((a, b) => a.at - b.at).map((s) => ({ at: +s.at.toFixed(2), what: s.what })),
    loudness: { input_i: j.input_i },
  });
  console.log(`[assemble] ${out}  ${total.toFixed(2)} s  (${cuts.length} cuts, ${caps.length} captions, ${placed.length} audio pieces)`);
}

main().catch((e) => {
  console.error('[assemble] FAILED', e);
  process.exit(1);
});
