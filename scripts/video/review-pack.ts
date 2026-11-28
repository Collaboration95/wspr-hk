// Review pack for a rendered cut: a contact sheet (one frame every N s, timestamped), a timeline
// (time → shot → audio → on-screen caption) and the narration script, for reviewers who don't play audio.
// Also checks: duration, and that no narration overlaps a clip (from the timeline and by silencedetect).
//   npx tsx scripts/video/review-pack.ts <cut.mp4> <outDir> [--every 4]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { VIDEO_DIR, duration, readJson, sh } from './common';

const [cut, outDir] = process.argv.slice(2);
const every = process.argv.includes('--every') ? Number(process.argv[process.argv.indexOf('--every') + 1]) : 4;
if (!cut || !outDir) throw new Error('usage: review-pack.ts <cut.mp4> <outDir>');
fs.mkdirSync(outDir, { recursive: true });

const total = duration(cut);
const n = Math.floor(total / every) + 1;
const cols = 5;
// One frame every `every` s (taken mid-interval), tiled with time stamps (this ffmpeg has no drawtext).
const fdir = path.join(outDir, 'frames');
fs.rmSync(fdir, { recursive: true, force: true });
fs.mkdirSync(fdir, { recursive: true });
for (let i = 0; i < n; i++) {
  const t = Math.min(total - 0.6, i * every + 0.5);
  sh('ffmpeg', ['-v', 'error', '-y', '-ss', t.toFixed(2), '-i', cut, '-frames:v', '1', '-vf', 'scale=640:-1', path.join(fdir, `${i}.jpg`)]);
}
{
  const browser = await chromium.launch({ headless: true, args: ['--use-mock-keychain', '--password-store=basic'] });
  const page = await browser.newPage({ viewport: { width: cols * 644 + 8, height: 400 } });
  const cells = Array.from({ length: n }, (_, i) => {
    const t = Math.min(total - 0.6, i * every + 0.5);
    const b64 = fs.readFileSync(path.join(fdir, `${i}.jpg`)).toString('base64');
    return `<figure><img src="data:image/jpeg;base64,${b64}"><figcaption>${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}</figcaption></figure>`;
  }).join('');
  await page.setContent(`<style>body{margin:0;background:#222;display:grid;grid-template-columns:repeat(${cols},640px);gap:4px;padding:4px}
    figure{margin:0;position:relative}img{display:block;width:640px}
    figcaption{position:absolute;left:6px;top:6px;background:rgba(0,0,0,.7);color:#fff;font:600 20px system-ui;padding:2px 8px;border-radius:6px}</style>${cells}`);
  await page.screenshot({ path: path.join(outDir, 'contact.png'), fullPage: true });
  await browser.close();
}

interface TL {
  total: number;
  audio: { at: number; end: number; kind: string; name: string; text?: string; from?: number }[];
  captions: { at: number; end: number; who: string; text: string }[];
  shots: { at: number; what: string }[];
}
const tl = readJson<TL>(path.join(VIDEO_DIR, 'build', 'timeline.json'));
const fmt = (s: number) => {
  const d = Math.round(s * 10);
  return `${Math.floor(d / 600)}:${((d % 600) / 10).toFixed(1).padStart(4, '0')}`;
};
const rowsOut: { at: number; col: string; text: string }[] = [];
for (const s of tl.shots) rowsOut.push({ at: s.at, col: 'SHOT', text: s.what });
for (const a of tl.audio)
  rowsOut.push({ at: a.at, col: a.kind === 'vo' ? 'NARRATION' : 'CLIP AUDIO', text: a.kind === 'vo' ? `[${a.name}, until ${fmt(a.end)}] "${a.text}"` : `${a.name} (real voice, from ${a.from}s) until ${fmt(a.end)}` });
for (const c of tl.captions) rowsOut.push({ at: c.at, col: 'CAPTION', text: `${c.who}: "${c.text}" until ${fmt(c.end)}` });
rowsOut.sort((a, b) => a.at - b.at || a.col.localeCompare(b.col));
const md = [
  `# Timeline (${fmt(total)} total)`,
  '',
  '| time | track | what |',
  '|---|---|---|',
  ...rowsOut.map((r) => `| ${fmt(r.at)} | ${r.col} | ${r.text.replace(/\|/g, '/')} |`),
  '',
  'Gaps between audio items (silence):',
  ...(() => {
    const a = [...tl.audio].sort((x, y) => x.at - y.at);
    const g: string[] = [];
    let end = 0;
    for (const x of a) {
      if (x.at - end > 1.0) g.push(`- ${fmt(end)} → ${fmt(x.at)}: ${(x.at - end).toFixed(1)} s`);
      end = Math.max(end, x.end);
    }
    if (total - end > 1.0) g.push(`- ${fmt(end)} → end: ${(total - end).toFixed(1)} s`);
    return g;
  })(),
].join('\n');
fs.writeFileSync(path.join(outDir, 'timeline.md'), md + '\n');

const script = tl.audio.filter((a) => a.kind === 'vo').map((a) => `[${fmt(a.at)}] ${a.text}`).join('\n\n');
fs.writeFileSync(path.join(outDir, 'narration.txt'), script + '\n');

// Checks.
const vos = tl.audio.filter((a) => a.kind === 'vo');
const clips = tl.audio.filter((a) => a.kind !== 'vo');
const overlaps = vos.flatMap((v) => clips.filter((c) => Math.min(v.end, c.end) - Math.max(v.at, c.at) > 0.05).map((c) => `${v.name}×${c.name}`));
// silencedetect on the final mix: every hand-off between narration and a clip must pass through silence.
const sdOut = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', cut, '-af', 'silencedetect=n=-42dB:d=0.12', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
const sil: [number, number][] = [];
for (const m of sdOut.matchAll(/silence_start: ([\d.]+)[\s\S]*?silence_end: ([\d.]+)/g)) sil.push([Number(m[1]), Number(m[2])]);
const seq = [...tl.audio].sort((x, y) => x.at - y.at);
const handoffs: string[] = [];
for (let i = 1; i < seq.length; i++) {
  const a = seq[i - 1], b = seq[i];
  if ((a.kind === 'vo') === (b.kind === 'vo')) continue;
  const ok = sil.some(([s0, s1]) => s1 > a.end - 0.15 && s0 < b.at + 0.15);
  handoffs.push(`${fmt(a.end)} ${a.name} → ${b.name} ${fmt(b.at)}: ${ok ? 'silence between' : 'NO SILENCE FOUND'}`);
}
fs.writeFileSync(path.join(outDir, 'checks.txt'), [`duration ${total.toFixed(2)} s`, `timeline overlaps: ${overlaps.length ? overlaps.join(', ') : 'none'}`, 'silencedetect hand-offs:', ...handoffs, '', 'silences:', ...sil.map(([x, y]) => `${x.toFixed(2)}–${y.toFixed(2)}`)].join('\n') + '\n');
console.log(`[pack] ${outDir}: ${fmt(total)} (${total.toFixed(2)} s), ${n} frames on the sheet; overlaps: ${overlaps.length ? overlaps.join(', ') : 'none'}; hand-offs without silence: ${handoffs.filter((h) => h.includes('NO')).length}`);
