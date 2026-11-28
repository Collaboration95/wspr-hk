// Assemble the demo video from the screen recording (scripts/record-demo.ts), the narration
// (scripts/video/tts.ts), the app's real demo clips and the deck slides.
//
//  - the real clip audio at the logged play times (slices of the doctor's recording included);
//  - narration only in its logged slots, which the recorder keeps clear of clips (checked here);
//  - each source levelled to -18 LUFS, then the mix two-pass loudnorm'd to -16 LUFS / -1.5 dBTP;
//  - English lower-thirds while Tamil plays; slides for the open and close; hard cuts, no music.
//
//   npx tsx scripts/video/assemble.ts [--out sollu-demo.mp4]
// Writes VIDEO_DIR/<out> and VIDEO_DIR/build/timeline.json.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { CAPTIONS, SPEAKER } from './captions';
import { ROOT, VIDEO_DIR, VO_DIR, duration, readJson, sh, writeJson } from './common';

const BUILD = path.join(VIDEO_DIR, 'build');
const REC = path.join(BUILD, 'rec');
const SLIDES = path.join(ROOT, 'deck/out');
const AUDIO = path.join(ROOT, 'public/demo/audio');
const TRANSCRIPTS = path.join(ROOT, 'scripts/fixtures/transcripts');
const outName = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : 'sollu-demo.mp4';
const FPS = 30;

// ---- edit decisions ---------------------------------------------------------------------------
const INTRO = [
  { slide: '00', hold: 4.0 },
  { slide: '01', hold: 0 }, // held until the problem line ends + tail
];
const INTRO_VO = { id: 'problem', at: 0.6, tail: 0.8 };
const REC_HEAD = 0.2; // seconds after rec-start where the app shot begins
const OUTRO = { slide: '08', vo: 'close', lead: 0.4, tail: 1.3 };
/** A plain-fact pill on the close slide. */
const OUTRO_PILL = { who: 'Run it', text: 'docker compose up  ·  ElevenLabs + OpenAI  ·  தமிழ் · हिन्दी · ಕನ್ನಡ' };
/** Trim silent stretches in the app recording longer than this, keeping KEEP seconds each side. */
const MAX_GAP = Number(process.env.MAX_GAP ?? 0.8);
const KEEP = 0.35;

// ---- inputs -----------------------------------------------------------------------------------
interface Ev { t: number; type: string; id?: string; dur?: number; shot?: string; label?: string; busy?: number; who?: string; text?: string }
interface AEv { kind: 'start' | 'end'; id: number; t: number; src?: string; size?: number; at: number; rate?: number }
const rec = readJson<{ events: Ev[]; audio: AEv[]; errors: string[] }>(path.join(REC, 'events.json'));
const frames = readJson<{ f: string; t: number }[]>(path.join(REC, 'frames.json'));
if (rec.errors.length) throw new Error(`recording had page errors: ${rec.errors.join(' | ')}`);
const t0 = rec.events.find((e) => e.type === 'rec-start')!.t + REC_HEAD;
const tEnd = rec.events.find((e) => e.type === 'rec-end')!.t;

// Source files by name and by byte size (the app replays clips as blob: URLs).
const bySize = new Map<number, string>();
for (const f of fs.readdirSync(AUDIO)) bySize.set(fs.statSync(path.join(AUDIO, f)).size, f);
const clipName = (a: AEv): string => {
  const m = a.src?.match(/\/demo\/audio\/([^/?#]+)$/);
  const f = m ? m[1] : a.size ? bySize.get(a.size) : undefined;
  if (!f) throw new Error(`cannot map audio ${a.src} (${a.size})`);
  return f;
};

interface Piece { kind: 'vo' | 'clip'; file: string; name: string; at: number; dur: number; offset: number; recT?: number }
const pieces: Piece[] = [];
for (const e of rec.events.filter((x) => x.type === 'vo')) {
  pieces.push({ kind: 'vo', file: path.join(VO_DIR, `${e.id}.mp3`), name: e.id!, at: e.t, dur: duration(path.join(VO_DIR, `${e.id}.mp3`)), offset: 0 });
}
for (const s of rec.audio.filter((a) => a.kind === 'start')) {
  const end = rec.audio.find((a) => a.kind === 'end' && a.id === s.id);
  const f = clipName(s);
  const rate = s.rate ?? 1;
  const full = duration(path.join(AUDIO, f));
  let dur = Math.min(full - s.at, ((end?.t ?? tEnd) - s.t) * rate);
  let at = s.t, offset = s.at;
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
const busy = [
  ...pieces.map((p) => [p.at, p.at + p.dur] as const),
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
const removedBefore = (t: number) => cuts.reduce((s, [a, b]) => s + (t >= b ? b - a : t > a ? t - a : 0), 0);

// ---- output timeline --------------------------------------------------------------------------
const introVoDur = duration(path.join(VO_DIR, `${INTRO_VO.id}.mp3`));
const introLen = INTRO_VO.at + introVoDur + INTRO_VO.tail;
INTRO[1].hold = introLen - INTRO[0].hold;
const A = introLen; // output time where the app shot starts
const appLen = tEnd - t0 - removedBefore(tEnd);
const recToOut = (t: number) => A + (t - t0) - removedBefore(t);
const closeDur = duration(path.join(VO_DIR, `${OUTRO.vo}.mp3`));
const outroLen = OUTRO.lead + closeDur + OUTRO.tail;
const total = A + appLen + outroLen;

interface Placed { kind: string; name: string; file: string; out: number; dur: number; offset: number }
const placed: Placed[] = [{ kind: 'vo', name: INTRO_VO.id, file: path.join(VO_DIR, `${INTRO_VO.id}.mp3`), out: INTRO_VO.at, dur: introVoDur, offset: 0 }];
for (const p of pieces) placed.push({ kind: p.kind, name: p.name, file: p.file, out: recToOut(p.at), dur: p.dur, offset: p.offset });
placed.push({ kind: 'vo', name: OUTRO.vo, file: path.join(VO_DIR, `${OUTRO.vo}.mp3`), out: A + appLen + OUTRO.lead, dur: closeDur, offset: 0 });

// No narration may overlap a clip.
const vos = placed.filter((p) => p.kind === 'vo');
const clips = placed.filter((p) => p.kind === 'clip');
for (const v of vos) for (const c of clips) {
  const o = Math.min(v.out + v.dur, c.out + c.dur) - Math.max(v.out, c.out);
  if (o > 0.05) throw new Error(`narration "${v.name}" overlaps clip ${c.name} by ${o.toFixed(2)} s`);
}

// ---- captions ---------------------------------------------------------------------------------
interface Cap { text: string; who: string; from: number; to: number; png: string }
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
  caps.push({ who: e.who!, text: e.text!, from: recToOut(e.t), to: recToOut(e.t) + e.dur!, png: '' });
}
caps.push({ ...OUTRO_PILL, from: A + appLen + OUTRO.lead + 0.3, to: total, png: '' });

async function renderCaptions() {
  const dir = path.join(BUILD, 'captions');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ headless: true, args: ['--use-mock-keychain', '--password-store=basic'] });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.setContent(`<!doctype html><html><head>
    <link href="https://fonts.googleapis.com/css2?family=Figtree:wght@500;600&display=swap" rel="stylesheet">
    <style>html,body{margin:0;background:transparent}
    .wrap{position:fixed;left:0;right:0;bottom:56px;display:flex;justify-content:center}
    .pill{display:flex;align-items:baseline;gap:16px;max-width:1400px;padding:16px 30px 18px;border-radius:999px;
      background:rgba(24,19,16,.74);color:#fff;font:500 38px/1.2 Figtree,system-ui,sans-serif;letter-spacing:.005em}
    .who{font:600 22px/1 Figtree,system-ui,sans-serif;color:rgba(255,255,255,.62);text-transform:uppercase;letter-spacing:.08em;white-space:nowrap}
    </style></head><body><div class="wrap"><div class="pill"><span class="who"></span><span class="t"></span></div></div></body></html>`);
  await page.evaluate(() => document.fonts.ready);
  for (const [i, c] of caps.entries()) {
    await page.evaluate(([who, t]) => {
      document.querySelector('.who')!.textContent = who;
      document.querySelector('.t')!.textContent = t;
    }, [c.who, c.text]);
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
    // split each frame's hold around cuts
    let segs: [number, number][] = [[Math.max(a, t0), Math.min(b, tEnd)]];
    for (const [ca, cb] of cuts) segs = segs.flatMap(([x, y]) => (cb <= x || ca >= y ? [[x, y]] : ([[x, ca], [cb, y]] as [number, number][]).filter(([p, q]) => q - p > 1e-4)));
    const held = segs.reduce((s, [x, y]) => s + (y - x), 0);
    if (held <= 0) continue;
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
  const slideIn = (s: string, len: number) => vIn.push('-loop', '1', '-framerate', String(FPS), '-t', len.toFixed(3), '-i', path.join(SLIDES, `${s}.png`));
  slideIn(INTRO[0].slide, INTRO[0].hold);
  slideIn(INTRO[1].slide, INTRO[1].hold);
  vIn.push('-i', app);
  slideIn(OUTRO.slide, outroLen);
  const capBase = 4;
  for (const c of caps) vIn.push('-i', c.png);
  let fc = '';
  for (let i = 0; i < 4; i++) fc += `[${i}:v]scale=1920:1080,fps=${FPS},format=yuv420p,setsar=1[v${i}];`;
  fc += `[v0][v1][v2][v3]concat=n=4:v=1:a=0[base0];`;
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
    const k = 4 + caps.length + i;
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
    { at: 0, what: `slide ${INTRO[0].slide} (title)` },
    { at: INTRO[0].hold, what: `slide ${INTRO[1].slide} (problem)` },
    { at: A, what: 'app' },
  ];
  for (const e of rec.events) {
    if (e.t < t0 || e.t > tEnd) continue;
    if (e.type === 'camera') shots.push({ at: recToOut(e.t), what: `camera → ${e.shot}` });
    if (e.type === 'click') shots.push({ at: recToOut(e.t), what: `click: ${e.label}` });
  }
  shots.push({ at: A + appLen, what: `slide ${OUTRO.slide} (close)` });
  const narration = readJson<{ lines: Record<string, string> }>(path.join(VIDEO_DIR, 'narration.json')).lines;
  writeJson(path.join(BUILD, 'timeline.json'), {
    total, cuts: cuts.map(([a, b]) => [recToOut(a), b - a]),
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
