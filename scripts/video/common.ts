// Shared paths and helpers for the demo-video pipeline (record-demo.ts, video/*.ts).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Main checkout (worktrees share its .git), where the git-ignored hack/ folder lives. */
export const MAIN = path.dirname(path.resolve(ROOT, execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: ROOT }).toString().trim()));
/** Media and work files live outside git: VIDEO_DIR, default hack/round2/video of the main checkout. */
export const VIDEO_DIR = path.resolve(process.env.VIDEO_DIR ?? path.join(MAIN, 'hack/round2/video'));
/** The language mix the main demo flow runs in (DEMO_LANG=ta|hi). Use a separate VIDEO_DIR per language. */
export const DEMO_LANG: 'ta' | 'hi' = process.env.DEMO_LANG === 'hi' ? 'hi' : 'ta';
export const VO_DIR = path.join(VIDEO_DIR, 'vo2');
export const NARRATION = path.join(VIDEO_DIR, 'narration.json');
/** The .env with the real keys (never printed or copied): ENV_FILE, default the main checkout's .env. */
export const ENV_FILE = path.resolve(process.env.ENV_FILE ?? path.join(MAIN, '.env'));

/** Read KEY=value pairs from ENV_FILE (only the names asked for). Values never leave this process's callers. */
export function readEnvFile(names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(ENV_FILE)) return out;
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m && names.includes(m[1])) out[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return out;
}

export interface Narration {
  voice_id: string;
  model_id: string;
  voice_settings: Record<string, number | boolean>;
  lines: Record<string, string>;
}

export const readJson = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
export const writeJson = (p: string, v: unknown) => fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n');

export function duration(file: string): number {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim();
  return Number(out);
}

/** Durations of the current narration lines (seconds), keyed by line id. */
export function voDurations(): Record<string, number> {
  const n = readJson<Narration>(NARRATION);
  const out: Record<string, number> = {};
  for (const id of Object.keys(n.lines)) {
    const f = path.join(VO_DIR, `${id}.mp3`);
    if (!fs.existsSync(f)) throw new Error(`missing narration ${f}; run scripts/video/tts.ts`);
    out[id] = duration(f);
  }
  return out;
}

export function sh(cmd: string, args: string[], opts: { quiet?: boolean } = {}): string {
  return execFileSync(cmd, args, { stdio: opts.quiet ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28 }).toString();
}
