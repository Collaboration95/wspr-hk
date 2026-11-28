// The UI's door into the brain: POST /api/parse, /api/answer and /api/classify (OpenAI on the server).
// There is no local stand-in. A failure throws BrainError and the UI shows "Couldn't read that · try again"
// with a retry; without the OpenAI key the controls that lead here are disabled ("key not set").
import * as followup from '../../shared/followup';
import type { Clip, DemoLang, DoseEvent, MedicineCard, Plan, Utterance, Word } from '../../shared/types';
import { scriptLang, type PatientLang } from './demoData';

/** A brain call that failed: no key (503), OpenAI error (502), timeout or network. */
export class BrainError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = 'BrainError';
  }
  get keyNotSet() {
    return this.status === 503;
  }
}

/** The line the UI shows for a brain failure. */
export const brainErrorText = (e: unknown) =>
  e instanceof BrainError && e.keyNotSet ? 'OpenAI key not set' : 'Couldn’t read that · try again';

async function post<T>(url: string, body: unknown, timeoutMs: number): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new BrainError(e instanceof Error ? e.message : 'network error');
  }
  if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) {
    let msg = `HTTP ${r.status}`;
    try {
      msg = ((await r.json()) as { error?: string }).error || msg;
    } catch {
      /* not JSON */
    }
    throw new BrainError(msg, r.status);
  }
  return (await r.json()) as T;
}

const EMPTY_FU: Plan['followUp'] = { id: 'followup', tests: [], followUpInDays: null, sourceText: '', status: 'confirmed', issues: [] };

/** Fill any fields the server left out, so the cards always render. */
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
 * POST /api/parse { transcript, text, words, lang } (lang 'ta' | 'hi' | 'kn', words with Scribe timings).
 * Returns the plan, which may have no medicines (the review screen then shows "+ say a medicine").
 * Throws BrainError on any failure. Never invents medicines.
 */
export async function parseVisit(utt: Utterance, lang: DemoLang): Promise<Plan> {
  const j = await post<Plan | { plan: Plan }>(
    '/api/parse',
    { transcript: utt.text, text: utt.text, words: utt.words, lang: scriptLang(lang) },
    35_000,
  );
  const p = sanitize('plan' in j ? j.plan : j);
  if (!p) throw new BrainError('bad plan');
  return p;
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

/**
 * Safety layer, not a fallback: a red flag gets 108 at once, the same deterministic check the server
 * runs before OpenAI. Everything else is answered by the server from confirmed cards only.
 */
const RED_FLAG = /நெஞ்சு வலி|மூச்சு|மயக்கம் போட|ಎದೆ ನೋವು|ಉಸಿರು|सीने में दर्द|छाती में दर्द|सांस|साँस|बेहोश|chest pain|breath|faint|unconscious/i;

interface ServerAnswer {
  kind: 'answer' | 'refer' | 'emergency' | 'unclear';
  cardId?: string;
  sourceSpan?: [number, number];
  cardSourceSpan?: [number, number];
}

/** POST /api/answer: find the confirmed card the question is about, else refer to the clinic. Throws BrainError. */
export async function answer(q: string, plan: Plan | null, lang: PatientLang): Promise<AnswerResult> {
  if (RED_FLAG.test(q)) return { tone: 'emergency' };
  if (!plan) return { tone: 'refer' };
  const r = await post<ServerAnswer>('/api/answer', { question: q, plan, lang }, 30_000);
  if (r.kind === 'emergency') return { tone: 'emergency' };
  if (r.kind === 'answer' && r.cardId && plan.medicines.some((m) => m.id === r.cardId))
    return { tone: 'answer', medicineId: r.cardId, span: r.sourceSpan ?? r.cardSourceSpan };
  return { tone: 'refer' };
}

// ---------------------------------------------------------------- check-in replies

export interface ReplyResult {
  taken: boolean;
  later: boolean;
  problem: boolean;
  symptom?: string; // English label for the doctor
}

interface ServerFollowUp {
  intent: 'taken' | 'not_yet' | 'skipped' | 'problem' | 'unclear';
  tookDose?: boolean;
  hasProblem?: boolean;
  escalate?: boolean;
  symptom?: string;
}

/** POST /api/classify: "taken but dizzy" comes back as taken + problem. Throws BrainError. */
export async function classifyReply(words: string, dose: DoseEvent, lang: PatientLang): Promise<ReplyResult> {
  const r = await post<ServerFollowUp>('/api/classify', { words, dose, lang }, 30_000);
  if (typeof r.intent !== 'string') throw new BrainError('bad reply');
  return {
    taken: !!r.tookDose || r.intent === 'taken',
    later: r.intent === 'not_yet',
    problem: !!r.hasProblem || !!r.escalate || r.intent === 'problem',
    symptom: r.symptom ?? undefined,
  };
}

/** Dose times for the check-ins, from the confirmed plan (scheduling, not the brain). */
export function doseSchedule(plan: Plan, visitAt: number): DoseEvent[] {
  try {
    const out = followup.buildDoseSchedule(plan, visitAt);
    if (out?.length) return out;
  } catch {
    /* the simple schedule below */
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
