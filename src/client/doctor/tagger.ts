// Live lavender tags over the streaming transcript (drug · morning · night · after · fix · test).
// A light client-side pass so tags land as words arrive; the brain's plan is the source of truth.
import * as drugs from '../../shared/drugs';
import type { Word } from '../../shared/types';

export interface Seg {
  text: string;
  tag?: string;
  strike?: boolean;
}

const norm = (s: string) => s.toLowerCase().replace(/[.,?!…"]/g, '');

let drugNames: Set<string> | null = null;
function isDrug(tok: string): boolean {
  if (!drugNames) {
    drugNames = new Set();
    const list = (drugs as { DRUGS?: { name: string; aliases?: string[] }[] }).DRUGS ?? [];
    for (const d of list) {
      drugNames.add(norm(d.name));
      for (const a of d.aliases ?? []) if (!a.includes(' ')) drugNames.add(norm(a));
    }
    ['amlodipine', 'metformin', 'glimepiride', 'gliclazide', 'telmisartan', 'atorvastatin', 'paracetamol', 'cetirizine'].forEach((n) => drugNames!.add(n));
  }
  const t = norm(tok);
  return drugNames.has(t) || /^glimi/.test(t);
}

const NUM = /^(\d+(\.\d+)?(mg)?|one|two|five|ten|twenty|forty|fifty|hundred|thousand|half)$/;
const MORNING = /^(காலையில|காலைல|காலை|morning|ಬೆಳಿಗ್ಗೆ)$/;
const NIGHT = /^(night|night-ல|night-la|இரவு|இரவுல|ராத்திரி|ರಾತ್ರಿ)$/;
const AFTERNOON = /^(மதியம்|afternoon|ಮಧ್ಯಾಹ್ನ)$/;
const ONE = /^(ஒன்னு|ஒண்ணு|ஒன்று|ஒரு|onnu|ಒಂದು)$/;
const DURATION = /^(மாசத்துக்கு|மாசம்|வாரம்|நாள்|days|weeks?|months?|ತಿಂಗಳು|ವಾರ|ದಿನ)$/;
const FOOD_HEAD = /^(சாப்பாட்டுக்கு|சாப்பாட்டுக்கும்|சாப்பிட்டுட்டு|சாப்பிட்ட|ಊಟದ|ಊಟಕ್ಕೆ|food)$/;
const AFTER = /^(அப்புறம்|அப்பறம்|பின்னாடி|ನಂತರ|after)$/;
const BEFORE = /^(முன்னாடி|முன்|ಮುಂಚೆ|before)$/;
const NO = /^(இல்ல|இல்லை|ಇಲ್ಲ|no)$/;

function food(toks: string[], i: number): { len: number; label: string } | null {
  if (!FOOD_HEAD.test(toks[i] ?? '')) return null;
  const n = toks[i + 1] ?? '';
  if (AFTER.test(n)) return { len: 2, label: 'after' };
  if (BEFORE.test(n)) return { len: 2, label: 'before' };
  return null;
}

export function tagWords(words: Word[] | string[]): Seg[] {
  const raw = words.map((w) => (typeof w === 'string' ? w : w.text));
  const toks = raw.map(norm);
  const out: Seg[] = [];
  const push = (from: number, len: number, tag?: string, strike?: boolean) =>
    out.push({ text: raw.slice(from, from + len).join(' '), tag, strike });

  let i = 0;
  while (i < raw.length) {
    const t = toks[i];
    // "BP tablet Amlodipine 5" / "Metformin 500"
    let s = i;
    if ((t === 'bp' || t === 'sugar') && toks[i + 1] === 'tablet' && isDrug(toks[i + 2] ?? '')) s = i + 2;
    if (isDrug(toks[s] ?? '')) {
      let len = s - i + 1;
      while (len < s - i + 3 && NUM.test(toks[i + len] ?? '')) len++;
      push(i, len, 'drug');
      i += len;
      continue;
    }
    // timing (+ "ஒன்னு") (+ food phrase)
    const tm = MORNING.test(t) ? 'morning' : NIGHT.test(t) ? 'night' : AFTERNOON.test(t) ? 'afternoon' : null;
    if (tm) {
      let len = 1 + (ONE.test(toks[i + 1] ?? '') ? 1 : 0);
      const f = food(toks, i + len);
      if (f) len += f.len;
      push(i, len, f ? `${tm} · ${f.label}` : tm);
      i += len;
      continue;
    }
    const f = food(toks, i);
    if (f) {
      push(i, f.len, f.label);
      i += f.len;
      continue;
    }
    // "ரெண்டு வாரம் இல்ல, ஒரு மாசம்" → strike the two words before, tag the correction
    if (NO.test(t) && /,$/.test(raw[i]) && i > 0) {
      const back = Math.min(2, out.length);
      for (let k = out.length - back; k < out.length; k++) if (!out[k].tag) out[k] = { ...out[k], strike: true };
      const len = Math.min(3, raw.length - i);
      push(i, len, 'fix');
      i += len;
      continue;
    }
    if (ONE.test(t) && DURATION.test(toks[i + 1] ?? '')) {
      push(i, 2, 'days');
      i += 2;
      continue;
    }
    if (toks[i + 1] === 'test') {
      push(i, 2, 'test');
      i += 2;
      continue;
    }
    push(i, 1);
    i++;
  }
  return out;
}
