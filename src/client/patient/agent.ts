// Patient-side follow-up agent: classify a check-in answer, record it, and the Day 3 understanding check.
// Guards the logic agent's optional exports (day3Question, checkUnderstanding) with local fallbacks.
import * as F from '../../shared/followup';
import type { DoseEvent, FollowUpResult, Plan } from '../../shared/types';
import { classifyRemote } from '../voice/api';
import { DOCTOR, PATIENT, useStore } from '../store';
import { usePatientUi } from './session';

type FollowupExtras = {
  day3Question?: (plan: Plan) => string;
  checkUnderstanding?: (words: string, plan: Plan) => unknown;
};
const FX = F as unknown as FollowupExtras;

export async function classify(words: string, dose: DoseEvent): Promise<FollowUpResult> {
  if (useStore.getState().config.llm) {
    try {
      const r = await classifyRemote(words, dose);
      if (r) return r;
    } catch {
      /* fall back to rules */
    }
  }
  try {
    return F.classifyFollowUp(words, dose);
  } catch {
    return { intent: 'unclear', reply: 'Sariya kekkala, innoru thadava sollunga.', escalate: false };
  }
}

/** Template replies for the tap buttons shown after two unclear answers. */
export const TAP_CHOICES: { label: string; words: string; result: FollowUpResult; cls: string }[] = [
  {
    label: 'Saapten ✓',
    words: 'Saapten',
    result: { intent: 'taken', reply: 'Romba nalladhu! Nalla oyvu edunga.', escalate: false },
    cls: 'bg-[#1faa59] text-white',
  },
  {
    label: 'Innum illa',
    words: 'Innum illa',
    result: { intent: 'not_yet', reply: 'Sari, 30 nimishathula thirumba nyaabagam paduththuren.', escalate: false },
    cls: 'bg-sky-600 text-white',
  },
  {
    label: 'Problem',
    words: 'Problem irukku',
    result: { intent: 'problem', reply: 'Doctor-kku udane solren. Romba kashtama irundha 108 koopidunga.', escalate: true },
    cls: 'bg-red-600 text-white',
  },
];

/** Record a classified answer on every dose of this call and post the chat bubbles. */
export function applyResult(doseIds: string[], words: string, res: FollowUpResult, audioUrl?: string) {
  const st = useStore.getState();
  for (const id of doseIds) {
    const patch =
      res.intent === 'not_yet'
        ? { status: 'upcoming' as const, at: st.clock + 30, patientWords: words, agentReply: res.reply }
        : res.intent === 'unclear'
          ? { patientWords: words, agentReply: res.reply }
          : { status: res.intent, patientWords: words, agentReply: res.reply };
    st.updateDose(id, patch);
  }
  const doseId = doseIds[0];
  st.addMessage({ from: 'patient', kind: audioUrl ? 'voice' : 'text', text: words, audioUrl, doseId });
  st.addMessage({ from: 'sollu', kind: 'text', text: res.reply, doseId });
  if (res.escalate || res.intent === 'problem') {
    const names = doseIds.map((id) => st.doses.find((d) => d.id === id)?.medicineName).filter(Boolean).join(', ');
    st.addMessage({ from: 'sollu', kind: 'alert', text: `${PATIENT.name}: “${words}”${names ? ` (${names})` : ''}. ${DOCTOR.name} paarppaanga.`, doseId });
  }
}

/** The medicine the Day 3 question is about: the night tablet if any, else the first one. */
function day3Medicine(plan: Plan) {
  const meds = plan.medicines.filter((m) => m.status === 'confirmed');
  return meds.find((m) => m.timing.includes('night') && m.food !== 'any') ?? meds.find((m) => m.food !== 'any') ?? meds[0];
}

export function day3Question(plan: Plan): string {
  try {
    if (FX.day3Question) {
      const q = FX.day3Question(plan);
      if (q) return q;
    }
  } catch {
    /* fallback */
  }
  const m = day3Medicine(plan);
  if (!m) return `${PATIENT.name} amma, ungal maathirai eppo saapdanum?`;
  const slot = m.timing.includes('night') ? 'Night tablet' : m.timing.includes('morning') ? 'Kaalai tablet' : `${m.name}`;
  return `${PATIENT.name} amma, oru chinna kelvi. ${slot} ${m.name} eppo saapdanum? Saapaattukku munnadiya, pinnadiya?`;
}

export interface Understanding {
  ok: boolean | null; // null → could not tell
  reply: string;
}

const AFTER = /apram|aprom|pinnadi|pinnaadi|after|baad|saapitta\s*apram|saaptu/i;
const BEFORE = /munnadi|munnaadi|before|pehle|verum\s*vayit|empty/i;

function localUnderstanding(words: string, plan: Plan): Understanding {
  const m = day3Medicine(plan);
  if (!m || m.food === 'any') return { ok: true, reply: 'Nalladhu, correct-a sonneenga.' };
  const saidAfter = AFTER.test(words);
  const saidBefore = BEFORE.test(words);
  if (saidAfter === saidBefore) return { ok: null, reply: 'Sariya puriyala. Saapaattukku munnadiya, pinnadiya?' };
  const right = (m.food === 'after') === saidAfter;
  const when = m.food === 'after' ? 'saapaattukku apram' : 'saapaattukku munnadi';
  return right
    ? { ok: true, reply: `Correct! ${m.name}, ${when}. Romba nalladhu.` }
    : { ok: false, reply: `Konjam maaththi sollanum: ${m.name}, ${when} saapdanum. Doctor-kkum theriyappaduththuren.` };
}

/** checkUnderstanding from the logic agent if present (any reasonable result shape), else local rules. */
export function checkUnderstanding(words: string, plan: Plan): Understanding {
  try {
    if (FX.checkUnderstanding) {
      const r = FX.checkUnderstanding(words, plan);
      if (typeof r === 'string') return { ok: null, reply: r };
      if (r && typeof r === 'object') {
        const o = r as Record<string, unknown>;
        const reply = [o.reply, o.say, o.text, o.message].find((x) => typeof x === 'string') as string | undefined;
        const tag = String(o.verdict ?? o.result ?? o.status ?? o.kind ?? o.intent ?? '').toLowerCase();
        let ok: boolean | null = null;
        for (const k of ['correct', 'ok', 'understood', 'right', 'match']) if (typeof o[k] === 'boolean') ok = o[k] as boolean;
        if (ok === null && tag) ok = /unclear|unknown/.test(tag) ? null : /^(correct|ok|right|understood|match|yes)/.test(tag) ? true : /wrong|incorrect|mismatch|partial|no/.test(tag) ? false : null;
        if (reply) return { ok, reply };
      }
    }
  } catch {
    /* fallback */
  }
  return localUnderstanding(words, plan);
}

/** Tap options for the Day 3 check after two unclear answers. */
export const DAY3_CHOICES = ['Saapaattukku munnadi', 'Saapaattukku apram'];

export function recordDay3(question: string, words: string, u: Understanding, audioUrl?: string) {
  const st = useStore.getState();
  st.addMessage({ from: 'patient', kind: audioUrl ? 'voice' : 'text', text: words, audioUrl });
  const id = st.addMessage({ from: 'sollu', kind: 'text', text: u.reply });
  usePatientUi.getState().setMeta(id, { understood: u.ok });
  if (u.ok === false) st.addMessage({ from: 'sollu', kind: 'alert', text: `Day 3 check: “${question}” → “${words}”. Plan konjam puriyala; doctor paarppaanga.` });
}
