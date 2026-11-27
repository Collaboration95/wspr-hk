// Demo cast, clip ids and mock transcripts/plans.
// The mocks are the UI's last resort: used only when the voice/brain modules or the cached
// transcripts in public/demo/transcripts/ are not there yet, so the page always runs end to end.
import type { DemoLang, Plan, Utterance, Word } from '../../shared/types';

export type PatientLang = 'ta' | 'kn';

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

export const PATIENTS: DemoPatient[] = [
  { id: 'p1', name: 'Lakshmi', age: 68, lang: 'ta', conditions: 'Diabetes · BP', langLabel: 'தமிழ்', color: 'var(--leaf)', slot: '10:40' },
  { id: 'p2', name: 'Manjunath', age: 54, lang: 'kn', conditions: 'BP', langLabel: 'ಕನ್ನಡ', color: 'var(--marigold)', slot: '10:50' },
  { id: 'p3', name: 'Fathima', age: 41, lang: 'ta', conditions: 'Thyroid', langLabel: 'தமிழ்', color: 'var(--voice-ink)', slot: '11:05' },
];

export const DOCTOR = { name: 'Dr. Priya Raman', short: 'Dr. Priya', initials: 'PR', clinic: 'Raman Family Clinic, Madurai' };

export const patientFor = (lang: DemoLang): DemoPatient => (lang === 'kn' ? PATIENTS[1] : PATIENTS[0]);

export type ClipKind = 'doctor' | 'question' | 'reply';
const CLIP_BASE: Record<ClipKind, string> = { doctor: 'doctor-wrapup', question: 'patient-question', reply: 'patient-reply' };
/** Clip ids match the files in public/demo/audio/ and public/demo/transcripts/. */
export const clipId = (kind: ClipKind, lang: PatientLang) => `${CLIP_BASE[kind]}-${lang}`;

/** Lay words out on a plausible speaking rhythm (seconds). */
function timed(text: string, lead = 0.3): Word[] {
  let t = lead;
  return text.split(/\s+/).filter(Boolean).map((w) => {
    const d = Math.min(0.85, 0.24 + w.length * 0.045);
    const word = { text: w, start: +t.toFixed(2), end: +(t + d).toFixed(2) };
    t += d + (/[,.?…]$/.test(w) ? 0.42 : 0.08);
    return word;
  });
}

// Same text as the real recordings' cached transcripts (public/demo/transcripts/*-ta.json).
const MOCK_TEXT: Record<string, string> = {
  'doctor-wrapup-ta':
    'சரி அம்மா, இந்த BP tablet Amlodipine five காலையில ஒண்ணு, Metformin five hundred night-ல சாப்பிட்டுட்டு அப்புறம் ஒண்ணு எடுத்துக்கணும். ஆ, ஒரு மாசத்துக்கு. அதுக்கப்புறம் sugar test... sugar test next week-க்கு எடுத்துக்கணும்.',
  'patient-question-ta': 'அ... night tablet சாப்பாட்டுக்கு முன்னாடியா இல்லை அப்புறமா?',
  'patient-reply-ta': 'இந்த tablet சாப்பிட்டேன் nightக்கு. ஆனா கொஞ்சம் தலை சுத்துது',
  'doctor-wrapup-kn':
    'ಸರಿ ಸರ್, ಈ BP tablet Telmisartan 40 ಬೆಳಿಗ್ಗೆ ಒಂದು. Atorvastatin 10 night ಊಟದ ನಂತರ, ಒಂದು ತಿಂಗಳು. Lipid test next week ಮಾಡಿಸಿ.',
  'patient-question-kn': 'Night ಮಾತ್ರೆ ಊಟಕ್ಕೆ ಮುಂಚೆನಾ, ನಂತರನಾ?',
  'patient-reply-kn': 'ತಗೊಂಡೆ, ಆದ್ರೆ ಸ್ವಲ್ಪ ತಲೆ ಸುತ್ತುತ್ತೆ',
};

export function mockUtterance(id: string): Utterance | null {
  const text = MOCK_TEXT[id];
  if (!text) return null;
  const words = timed(text);
  return { text, words, durationSec: +(words[words.length - 1].end + 0.4).toFixed(2), provider: 'mock' };
}

const fu = (p: Partial<Plan['followUp']>): Plan['followUp'] => ({
  id: 'followup',
  tests: [],
  followUpInDays: null,
  sourceText: '',
  status: 'confirmed',
  issues: [],
  ...p,
});

/** The plan the brain should produce for each doctor clip (word spans index the mock words above). */
export function mockPlan(id: string): Plan | null {
  if (id === 'doctor-wrapup-ta')
    return {
      medicines: [
        { id: 'm1', name: 'Amlodipine', strengthMg: 5, dose: 1, timing: ['morning'], food: 'any', durationDays: 30, sourceText: 'BP tablet Amlodipine five காலையில ஒண்ணு,', sourceSpan: [3, 8], matchScore: 0.97, candidates: [], status: 'confirmed', issues: [] },
        { id: 'm2', name: 'Metformin', strengthMg: 500, dose: 1, timing: ['night'], food: 'after', durationDays: 30, sourceText: 'Metformin five hundred night-ல சாப்பிட்டுட்டு அப்புறம் ஒண்ணு எடுத்துக்கணும்.', sourceSpan: [9, 16], matchScore: 0.99, candidates: [], status: 'confirmed', issues: [] },
      ],
      followUp: fu({ tests: ['Sugar test'], followUpInDays: 7, sourceText: 'sugar test next week-க்கு எடுத்துக்கணும்.', sourceSpan: [23, 27] }),
    };
  if (id === 'doctor-wrapup-kn')
    return {
      medicines: [
        { id: 'k1', name: 'Telmisartan', strengthMg: 40, dose: 1, timing: ['morning'], food: 'any', durationDays: 30, sourceText: 'BP tablet Telmisartan 40 ಬೆಳಿಗ್ಗೆ ಒಂದು', sourceSpan: [3, 8], matchScore: 0.96, candidates: [], status: 'confirmed', issues: [] },
        { id: 'k2', name: 'Atorvastatin', strengthMg: 10, dose: 1, timing: ['night'], food: 'after', durationDays: 30, sourceText: 'Atorvastatin 10 night ಊಟದ ನಂತರ', sourceSpan: [9, 13], matchScore: 0.98, candidates: [], status: 'confirmed', issues: [] },
      ],
      followUp: fu({ tests: ['Lipid test'], followUpInDays: 7, sourceText: 'Lipid test next week ಮಾಡಿಸಿ.', sourceSpan: [16, 20] }),
    };
  return null;
}

/** Short English gloss of a patient's problem words, for the doctor's flag card. */
export function glossProblem(words: string): string {
  const w = words.toLowerCase();
  if (/சுத்து|ಸುತ್ತು|dizz|மயக்க/.test(w)) return 'dizzy';
  if (/வாந்தி|ವಾಂತಿ|vomit/.test(w)) return 'vomiting';
  if (/நெஞ்சு|ಎದೆ|chest/.test(w)) return 'chest pain';
  if (/வலி|ನೋವು|pain/.test(w)) return 'pain';
  return 'not feeling well';
}

/** The problem clause from a reply: what follows "ஆனா"/"ಆದ್ರೆ" ("taken, but a bit dizzy" → "a bit dizzy"). */
export function problemClause(words: string): string {
  const parts = words.split(/\s*(?:ஆனா|ஆனால்|ಆದ್ರೆ|ಆದರೆ|but)\s+/);
  return (parts.length > 1 ? parts[parts.length - 1] : words).replace(/[.?!]+$/, '');
}
