// The video's own title, problem and closing cards (1920×1080 PNGs), in the app's Warm Flow palette.
// They replace the deck slides, which change independently of the video.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright';
import { DEMO_LANG, ROOT } from './common';

const icon = () => `data:image/png;base64,${fs.readFileSync(path.join(ROOT, 'assets/mascot/icon.png')).toString('base64')}`;

const BASE = `
<link href="https://fonts.googleapis.com/css2?family=EB+Garamond:wght@500&family=Figtree:wght@500;600;700&family=JetBrains+Mono:wght@500&family=Noto+Sans+Tamil:wght@500;600&family=Noto+Sans+Devanagari:wght@500;600&display=swap" rel="stylesheet">
<style>
  html, body { margin: 0; width: 1920px; height: 1080px; }
  body { background: #FFF6E5; color: #211A16; font-family: Figtree, 'Noto Sans Tamil', system-ui, sans-serif;
    display: flex; flex-direction: column; align-items: center; justify-content: center; overflow: hidden; }
  .band { position: fixed; left: 0; right: 0; bottom: 0; height: 18px; background: #F4A62A; }
  .icon { image-rendering: pixelated; display: block; }
  .name { font: 500 150px/1 'EB Garamond', serif; letter-spacing: -.01em; }
  .tag { font: 600 64px/1.1 Figtree, sans-serif; margin-top: 26px; }
  .tag b { background: #FCE7BF; padding: 0 14px; border-radius: 14px; font-weight: 600; }
  .ta { font: 500 34px/1 'Noto Sans Tamil', sans-serif; color: #8C8073; margin-top: 26px; }
  .mono { font: 500 34px/1 'JetBrains Mono', monospace; }
</style>`;

const CARDS: Record<string, string> = {
  title: `
    <img class="icon" src="${icon()}" width="220" height="220">
    <div class="name" style="margin-top:30px">Sollu</div>
    <div class="tag"><b>No more missed doses.</b></div>
    ${DEMO_LANG === 'hi' ? '' : '<div class="ta">சொல்லு · "say it"</div>'}
    <div class="band"></div>`,
  problem: `
    <div style="display:flex;gap:90px;align-items:flex-start">
      <div style="width:760px">
        <div class="lab">In the clinic</div>
        <div class="said">${DEMO_LANG === 'hi' ? 'Amlodipine five सुबह एक। Metformin five hundred रात को खाने के बाद एक…' : 'Amlodipine five காலையில ஒண்ணு, Metformin five hundred night-ல சாப்பிட்டுட்டு அப்புறம் ஒண்ணு…'}</div>
      </div>
      <div style="width:520px">
        <div class="lab">At home</div>
        <div class="slip"><div>Amlodipine 5 mg</div><div>1 – 0 – 0</div><div style="margin-top:22px">Metformin 500 mg</div><div>0 – 0 – 1</div></div>
      </div>
    </div>
    <style>
      .lab { font: 600 26px/1 Figtree; letter-spacing: .14em; text-transform: uppercase; color: #8C8073; margin-bottom: 26px; }
      .said { background: #EEDCFF; color: #3d2a5c; font: 500 44px/1.45 Figtree, 'Noto Sans Tamil', 'Noto Sans Devanagari'; padding: 38px 44px; border-radius: 40px 40px 40px 10px; }
      .slip { background: #FFFDF8; box-shadow: 0 0 0 2px #EADFCC, 0 18px 40px -24px rgba(33,26,22,.4); padding: 40px 48px; transform: rotate(-2deg);
        font: 500 40px/1.35 'JetBrains Mono', monospace; color: #4a4038; }
    </style>
    <div class="band"></div>`,
  close: `
    <div style="display:flex;align-items:center;gap:40px">
      <img class="icon" src="${icon()}" width="150" height="150">
      <div><div class="name" style="font-size:120px">Sollu</div><div style="font:600 40px/1 Figtree;margin-top:14px">No more missed doses.</div></div>
    </div>
    <div class="rows">
      <div><span>Speech</span>ElevenLabs Scribe</div>
      <div><span>Plan</span>OpenAI gpt-5-mini</div>
    </div>
    <style>
      .rows { display: flex; gap: 28px; margin-top: 70px; }
      .rows div { background: #FFFDF8; box-shadow: 0 0 0 2px #EADFCC; border-radius: 999px; padding: 22px 36px; font: 600 42px/1 Figtree; }
      .rows span { font: 600 24px/1 Figtree; letter-spacing: .12em; text-transform: uppercase; color: #8C8073; margin-right: 18px; }
      .run { margin-top: 56px; background: #211A16; color: #FFF6E5; padding: 22px 34px; border-radius: 18px; font-size: 32px; }
    </style>
    <div class="band"></div>`,
};

/** Render every card to <dir>/<name>.png; returns their paths by name. */
export async function renderCards(page: Page, dir: string): Promise<Record<string, string>> {
  fs.mkdirSync(dir, { recursive: true });
  await page.setViewportSize({ width: 1920, height: 1080 });
  const out: Record<string, string> = {};
  for (const [name, html] of Object.entries(CARDS)) {
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8">${BASE}</head><body>${html}</body></html>`, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    out[name] = path.join(dir, `${name}.png`);
    await page.screenshot({ path: out[name] });
  }
  return out;
}
