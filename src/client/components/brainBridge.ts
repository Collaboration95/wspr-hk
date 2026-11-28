// The UI's door into the brain (owned by the logic agent; being rewritten in parallel).
// Calls go through the current exports, feature-checked, with UI-side fallbacks so the demo never stalls.
import * as parser from '../../shared/parser';
import * as answers from '../../shared/answers';
import * as followup from '../../shared/followup';
import type { Clip, DemoLang, DoseEvent, FollowUpResult, MedicineCard, PatientAnswer, Plan, Utterance, Word } from '../../shared/types';
import { scriptLang, type PatientLang } from './demoData';

const fn = <T>(mod: object, name: string): T | null => {
  const f = (mod as Record<string, unknown>)[name];
  return typeof f === 'function' ? (f as T) : null;
};

const EMPTY_FU: Plan['followUp'] = { id: 'followup', tests: [], followUpInDays: null, sourceText: '', status: 'confirmed', issues: [] };

/** Fill any fields a provider left out, so the cards always render. */
function sanitize(p: Partial<Plan> | null | undefined): Plan | null {
  if (!p || !Array.isArray(p.medicines)) return null;
  const medicines: MedicineCard[] = p.medicines.map((m, i) => ({
    id: m.id || `m${i + 1}`,
    name: m.name || '?',
    strengthMg: m.strengthMg ?? null,
    dose: m.dose || 1,
    timing: m.timing?.length ? m.timing : ['morning'],
    food: m.food ?? 'any',
    durationDays: m.durationDays ?? null,
    sourceText: m.sourceText ?? '',
    sourceSpan: m.sourceSpan,
    matchScore: m.matchScore ?? 1,
    candidates: m.candidates ?? [],
    status: m.status ?? 'unconfirmed',
    issues: m.issues ?? [],
  }));
  return { medicines, followUp: { ...EMPTY_FU, ...(p.followUp ?? {}) } };
}

/**
 * Server brain → shared rule parser → an empty plan. Never invents medicines: when nothing is heard
 * the review screen shows its empty state ("+ say a medicine").
 *
 * Request: POST /api/parse { transcript, text, words, lang } where lang is 'ta' | 'hi' | 'kn'
 * (the switcher's language mix) and words carry Scribe timings (0 for browser STT).
 */
export async function parseVisit(utt: Utterance, lang: DemoLang): Promise<Plan> {
  const l = scriptLang(lang);
  try {
    const r = await fetch('/api/parse', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ transcript: utt.text, text: utt.text, words: utt.words, lang: l }),
      // A hung server must not leave the doctor on the thinking screen; fall back to local rules.
      signal: AbortSignal.timeout(15_000),
    });
    if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) {
      const j = (await r.json()) as Plan | { plan: Plan };
      const p = sanitize('plan' in j ? j.plan : j);
      if (p?.medicines.length) return p;
    }
  } catch {
    /* server not up */
  }
  try {
    const parse = fn<(t: string, w?: Word[], lang?: PatientLang) => Plan>(parser, 'parsePlan');
    const norm = fn<(p: Plan) => Plan>(parser, 'normalizePlan');
    const raw = parse?.(utt.text, utt.words, l);
    const p = sanitize(raw && norm ? norm(raw) : raw);
    if (p) return p;
  } catch (e) {
    console.warn('[sollu] parsePlan failed', e);
  }
  return { medicines: [], followUp: { ...EMPTY_FU, sourceText: utt.text } };
}

/** Locate a card's words in the visit transcript: its sourceSpan, else a text match of sourceText. */
export function spanFor(sourceText: string, span: [number, number] | undefined, words: Word[]): [number, number] | null {
  if (span && words[span[0]] && words[span[1]]) return span;
  const target = sourceText.split(/\s+/).filter(Boolean);
  if (!target.length) return null;
  const norm = (s: string) => s.toLowerCase().replace(/[.,?!…]/g, '');
  for (let i = 0; i + target.length <= words.length; i++)
    if (target.every((t, k) => norm(words[i + k].text) === norm(t))) return [i, i + target.length - 1];
  return null;
}

/** The doctor's own clip for a field, cut by word times from the visit recording. */
export function clipFor(sourceText: string, span: [number, number] | undefined, utt: Utterance | null): Clip {
  if (!utt) return { duration: 3 };
  const s = spanFor(sourceText, span, utt.words);
  if (!s) return { src: utt.audioUrl, duration: utt.durationSec };
  const start = Math.max(0, utt.words[s[0]].start - 0.08);
  const end = utt.words[s[1]].end + 0.15;
  return { src: utt.audioUrl, start, end, duration: Math.max(1, end - start) };
}

// ---------------------------------------------------------------- patient Q&A

export type AnswerResult =
  | { tone: 'answer'; medicineId: string; span?: [number, number] }
  | { tone: 'refer' }
  | { tone: 'emergency' };

const RED_FLAG = /நெஞ்சு வலி|மூச்சு|மயக்கம் போட|ಎದೆ ನೋವು|ಉಸಿರು|सीने में दर्द|छाती में दर्द|सांस|साँस|बेहोश|chest pain|breath|faint|unconscious/i;

/** Answer only from confirmed cards: find the card the question is about, else refer to the clinic. */
export function answer(q: string, plan: Plan | null): AnswerResult {
  if (RED_FLAG.test(q)) return { tone: 'emergency' };
  try {
    const a = fn<(q: string, p: Plan) => PatientAnswer>(answers, 'answerQuestion');
    const r = plan && a ? a(q, plan) : null;
    if (r?.kind === 'emergency') return { tone: 'emergency' };
    if (r?.kind === 'answer' && r.cardId && plan?.medicines.some((m) => m.id === r.cardId))
      return { tone: 'answer', medicineId: r.cardId, span: r.sourceSpan ?? r.cardSourceSpan };
    if (r?.kind === 'refer') return { tone: 'refer' };
  } catch {
    /* fall through to the local matcher */
  }
  if (!plan) return { tone: 'refer' };
  const t = q.toLowerCase();
  const byName = plan.medicines.find((m) => t.includes(m.name.toLowerCase().replace('…', '')));
  if (byName) return { tone: 'answer', medicineId: byName.id };
  const timing = /night|இரவு|ராத்திரி|ರಾತ್ರಿ|रात/.test(t) ? 'night' : /காலை|morning|ಬೆಳಿಗ್ಗೆ|सुबह/.test(t) ? 'morning' : /மதியம்|afternoon|ಮಧ್ಯಾಹ್ನ|दोपहर/.test(t) ? 'afternoon' : null;
  const byTime = timing && plan.medicines.find((m) => m.timing.includes(timing));
  if (byTime) return { tone: 'answer', medicineId: byTime.id };
  return { tone: 'refer' };
}

// ---------------------------------------------------------------- check-in replies

export interface ReplyResult {
  taken: boolean;
  later: boolean;
  problem: boolean;
  symptom?: string; // English label for the doctor
}

/** Merge the brain's classifier with a script-aware matcher, so "taken but dizzy" logs both. */
export function classifyReply(words: string, dose: DoseEvent, lang: PatientLang): ReplyResult {
  const w = words.toLowerCase();
  const TAKEN: Record<PatientLang, RegExp> = {
    ta: /சாப்டேன்|சாப்ட்டேன்|சாப்பிட்டேன்|போட்டேன்|taken/,
    hi: /ले ली|ले लिया|खा ली|खा लिया|taken/,
    kn: /ತಗೊಂಡೆ|ತೊಗೊಂಡೆ|taken/,
  };
  const taken = (TAKEN[lang] ?? TAKEN.ta).test(w);
  const later = /அப்புறம்|அப்பறம்|ಆಮೇಲೆ|बाद में|later/.test(w) && !taken;
  const problem = /சுத்து|வலி|சரியில்ல|மயக்க|வாந்தி|ಸುತ್ತು|ನೋವು|ಸರಿ ಇಲ್ಲ|ವಾಂತಿ|चक्कर|दर्द|ठीक नहीं|उल्टी|dizz|pain|vomit/.test(w);
  try {
    const c = fn<(w: string, d: DoseEvent) => FollowUpResult>(followup, 'classifyFollowUp');
    const r = c?.(words, dose);
    if (r)
      return {
        taken: taken || !!r.tookDose || r.intent === 'taken',
        later: later || r.intent === 'not_yet',
        problem: problem || !!r.hasProblem || r.escalate || r.intent === 'problem',
        symptom: r.symptom,
      };
  } catch {
    /* local result */
  }
  return { taken, later, problem };
}

export function doseSchedule(plan: Plan, visitAt: number): DoseEvent[] {
  try {
    const b = fn<(p: Plan, v: number) => DoseEvent[]>(followup, 'buildDoseSchedule');
    const out = b?.(plan, visitAt);
    if (out?.length) return out;
  } catch {
    /* local */
  }
  const TM = { morning: 8 * 60, afternoon: 13 * 60, night: 21 * 60 } as const;
  const out: DoseEvent[] = [];
  for (let day = 0; day < 3; day++)
    for (const m of plan.medicines)
      for (const t of m.timing) {
        const at = day * 1440 + TM[t];
        if (at > visitAt) out.push({ id: `${m.id}_${day}_${t}`, medicineId: m.id, medicineName: m.name, day, timing: t, at, status: 'upcoming' });
      }
  return out.sort((a, b) => a.at - b.at);
}
