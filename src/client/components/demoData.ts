// Demo cast and clip ids, read from the shared contract in src/shared/demoScripts.ts.
// One patient persona per language mix; the page's language switcher picks which one is in the room.
import type { DemoLang, Utterance, Word } from '../../shared/types';
import { DEMO_SCRIPTS, type DemoScript, type ScriptLang } from '../../shared/demoScripts';

export type PatientLang = ScriptLang;
export const SCRIPT_LANGS: ScriptLang[] = ['ta', 'hi', 'kn'];

export interface DemoPatient {
  id: string;
  name: string;
  age: number;
  lang: PatientLang;
  conditions: string;
  langLabel: string;
  color: string; // avatar fill
  slot: string; // today's appointment time
}

const LOOK: Record<ScriptLang, { id: string; langLabel: string; color: string; slot: string }> = {
  ta: { id: 'p1', langLabel: 'தமிழ்', color: 'var(--leaf)', slot: '10:40' },
  hi: { id: 'p2', langLabel: 'हिन्दी', color: 'var(--voice-ink)', slot: '10:50' },
  kn: { id: 'p3', langLabel: 'ಕನ್ನಡ', color: 'var(--marigold)', slot: '11:05' },
};

export const PATIENTS: DemoPatient[] = SCRIPT_LANGS.map((l) => ({ ...DEMO_SCRIPTS[l].patient, lang: l, ...LOOK[l] }));

export const DOCTOR = { name: 'Dr. Priya Raman', short: 'Dr. Priya', initials: 'PR', clinic: 'Raman Family Clinic, Madurai' };

/** The language mix in use ('auto' behaves as Tamil + English). */
export const scriptLang = (lang: DemoLang): ScriptLang => (lang === 'hi' || lang === 'kn' ? lang : 'ta');
export const scriptFor = (lang: DemoLang): DemoScript => DEMO_SCRIPTS[scriptLang(lang)];
export const patientFor = (lang: DemoLang): DemoPatient => PATIENTS.find((p) => p.lang === scriptLang(lang))!;

export type ClipKind = 'doctor' | 'question' | 'reply';
/** Clip ids match the files in public/demo/audio/ and public/demo/transcripts/. */
export const clipId = (kind: ClipKind, lang: PatientLang) => DEMO_SCRIPTS[lang].clips[kind];

/** Lay words out on a plausible speaking rhythm (seconds). */
function timed(text: string, lead = 0.3): Word[] {
  let t = lead;
  return text.split(/\s+/).filter(Boolean).map((w) => {
    const d = Math.min(0.85, 0.24 + w.length * 0.045);
    const word = { text: w, start: +t.toFixed(2), end: +(t + d).toFixed(2) };
    t += d + (/[,.?…।]$/.test(w) ? 0.42 : 0.08);
    return word;
  });
}

/**
 * Last resort when a clip's cached transcript can't be loaded: the scripted line for that clip id,
 * on an estimated rhythm. Real clips and transcripts exist for every language, so this only runs
 * if a file fails to load.
 */
export function scriptedUtterance(id: string): Utterance | null {
  for (const s of Object.values(DEMO_SCRIPTS))
    for (const kind of ['doctor', 'question', 'reply'] as const)
      if (s.clips[kind] === id) {
        const words = timed(s[kind]);
        return { text: s[kind], words, durationSec: +(words[words.length - 1].end + 0.4).toFixed(2), provider: 'mock' };
      }
  return null;
}

/** Short English gloss of a patient's problem words, for the doctor's flag card. */
export function glossProblem(words: string): string {
  const w = words.toLowerCase();
  if (/சுத்து|ಸುತ್ತು|चक्कर|dizz|மயக்க/.test(w)) return 'dizzy';
  if (/வாந்தி|ವಾಂತಿ|उल्टी|vomit/.test(w)) return 'vomiting';
  if (/நெஞ்சு|ಎದೆ|सीने|छाती|chest/.test(w)) return 'chest pain';
  if (/வலி|ನೋವು|दर्द|pain/.test(w)) return 'pain';
  return 'not feeling well';
}

/** The problem clause from a reply: what follows "ஆனா"/"ಆದ್ರೆ"/"पर" ("taken, but a bit dizzy" → "a bit dizzy"). */
export function problemClause(words: string): string {
  const parts = words.split(/[,\s]*(?:ஆனா|ஆனால்|ಆದ್ರೆ|ಆದರೆ|पर|लेकिन|मगर|but)\s+/);
  return (parts.length > 1 ? parts[parts.length - 1] : words).replace(/[.?!।]+$/, '');
}
