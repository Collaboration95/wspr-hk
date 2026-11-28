// Shared live state for both phones. Doctor send → patient thread; patient problem → doctor flag.
import { create } from 'zustand';
import type {
  ChatMessage,
  DemoLang,
  DoseEvent,
  Flag,
  FollowUpCard,
  MedicineCard,
  Plan,
  ProviderConfig,
  Utterance,
  Word,
} from '../shared/types';
import { doseSchedule } from './components/brainBridge';
import { patientFor } from './components/demoData';
import { strings } from './components/i18n';

/** The visit happens on day 0 at 10:40 (simulated minutes since day-0 00:00). */
export const VISIT_AT = 10 * 60 + 40;
export const NIGHT = 21 * 60;

export type DoctorPhase = 'idle' | 'listening' | 'parsing' | 'review' | 'sent';
export type DoctorTab = 'today' | 'followups';
export type Source = 'clip' | 'mic';
export type FixMode = 'fix' | 'add';

export interface PatientRec {
  kind: 'question' | 'reply';
  source: Source;
  startedAt: number; // performance.now()
}

let seq = 0;
export const uid = (p = 'id') => `${p}_${Date.now().toString(36)}_${(seq++).toString(36)}`;

/** Bumped on reset so stale timers and captures from an earlier run do nothing. */
let epoch = 0;
export const currentEpoch = () => epoch;
const later = (ms: number, f: () => void) => {
  const e = epoch;
  setTimeout(() => e === epoch && f(), ms);
};

/** A patient-side failure shown above the ask bar, with an optional retry of the same step. */
export interface PatientError {
  text: string;
  retry?: () => void;
}

interface State {
  config: ProviderConfig;
  /** True once GET /api/config has answered (controls stay disabled until then). */
  configLoaded: boolean;
  lang: DemoLang;

  // doctor
  tab: DoctorTab;
  phase: DoctorPhase;
  source: Source | null;
  words: Word[]; // live transcript while listening
  visit: Utterance | null; // the finished recording
  plan: Plan | null;
  /** Holding ● Fix ('fix') or "+ say a medicine" ('add'). */
  fixing: FixMode | null;
  doctorError: string | null;
  /** The brain failed on the visit transcript: the thinking screen shows "Couldn't read that" + retry. */
  parseFailed: boolean;

  // patient
  messages: ChatMessage[];
  sentPlan: Plan | null;
  sentVisit: Utterance | null;
  patientRec: PatientRec | null;
  patientWords: Word[];
  patientError: PatientError | null;

  // follow-up agent
  clock: number;
  doses: DoseEvent[];
  flags: Flag[];

  setConfig(c: ProviderConfig): void;
  setLang(l: DemoLang): void;
  setTab(t: DoctorTab): void;
  setPhase(p: DoctorPhase): void;
  startListening(source: Source): void;
  setWords(w: Word[]): void;
  setVisit(u: Utterance | null): void;
  setPlan(p: Plan | null): void;
  setFixing(f: FixMode | null): void;
  setDoctorError(e: string | null): void;
  setParseFailed(f: boolean): void;
  setPatientError(e: PatientError | null): void;
  cancelVisit(): void;
  updateMedicine(id: string, patch: Partial<MedicineCard>): void;
  pickCandidate(id: string, candidate: string): void;
  updateFollowUp(patch: Partial<FollowUpCard>): void;
  canSend(): boolean;
  send(): { ok: true } | { ok: false; reason: string };

  setPatientRec(r: PatientRec | null): void;
  setPatientWords(w: Word[]): void;
  addMessage(m: Omit<ChatMessage, 'id' | 'at'> & { at?: number }): string;
  addMedicines(plan: Plan): void;
  updateDose(id: string, patch: Partial<DoseEvent>): void;
  advanceTo(minutes: number): DoseEvent[];
  addFlag(f: Omit<Flag, 'id' | 'at' | 'seen'>): void;
  setFlagSeen(id: string): void;
  reset(): void;
}

const initial = () => ({
  tab: 'today' as DoctorTab,
  phase: 'idle' as DoctorPhase,
  source: null as Source | null,
  words: [] as Word[],
  visit: null as Utterance | null,
  plan: null as Plan | null,
  fixing: null as FixMode | null,
  doctorError: null as string | null,
  parseFailed: false,
  messages: [] as ChatMessage[],
  sentPlan: null as Plan | null,
  sentVisit: null as Utterance | null,
  patientRec: null as PatientRec | null,
  patientWords: [] as Word[],
  patientError: null as PatientError | null,
  clock: VISIT_AT,
  doses: [] as DoseEvent[],
  flags: [] as Flag[],
});

/** "Glimepiride 1" → name + strength. */
function splitCandidate(c: string): { name: string; strengthMg: number | null } {
  const m = c.match(/^(.*?)\s+(\d+(?:\.\d+)?)\s*(?:mg)?$/i);
  return m ? { name: m[1], strengthMg: Number(m[2]) } : { name: c, strengthMg: null };
}

export const useStore = create<State>((set, get) => ({
  config: { stt: null, llm: null, ready: false, missing: [] },
  configLoaded: false,
  lang: 'ta',
  ...initial(),

  setConfig: (config) => set({ config, configLoaded: true }),
  setLang: (lang) => {
    const switched = patientFor(lang).id !== patientFor(get().lang).id;
    if (switched) {
      epoch++;
      set({ ...initial(), lang });
    } else set({ lang });
  },
  setTab: (tab) => set({ tab }),
  setPhase: (phase) => set({ phase }),
  startListening: (source) => set({ phase: 'listening', source, words: [], visit: null, plan: null, doctorError: null, parseFailed: false, tab: 'today' }),
  setWords: (words) => set({ words }),
  setVisit: (visit) => set({ visit }),
  setPlan: (plan) => set({ plan }),
  setFixing: (fixing) => set({ fixing }),
  setDoctorError: (doctorError) => set({ doctorError }),
  setParseFailed: (parseFailed) => set({ parseFailed }),
  setPatientError: (patientError) => set({ patientError }),
  cancelVisit: () => set({ phase: 'idle', source: null, words: [], visit: null, plan: null, fixing: null, parseFailed: false }),

  updateMedicine: (id, patch) =>
    set((s) => (s.plan ? { plan: { ...s.plan, medicines: s.plan.medicines.map((m) => (m.id === id ? { ...m, ...patch } : m)) } } : s)),

  /** Append cards heard by "+ say a medicine"; fills tests/review only if the plan had none. */
  addMedicines: (more) =>
    set((s) => {
      if (!s.plan) return s;
      const taken = new Set(s.plan.medicines.map((m) => m.id));
      const fresh = more.medicines.map((m, i) => {
        let id = m.id;
        for (let k = i + 1; taken.has(id); k++) id = `${m.id}_${k}`;
        taken.add(id);
        return { ...m, id, sourceSpan: undefined };
      });
      const fu = s.plan.followUp;
      const keepFu = fu.tests.length > 0 || fu.followUpInDays != null;
      return { plan: { medicines: [...s.plan.medicines, ...fresh], followUp: keepFu ? fu : { ...more.followUp, sourceSpan: undefined } } };
    }),

  pickCandidate: (id, candidate) => get().updateMedicine(id, { ...splitCandidate(candidate), status: 'confirmed', candidates: [], issues: [], matchScore: 1 }),

  updateFollowUp: (patch) => set((s) => (s.plan ? { plan: { ...s.plan, followUp: { ...s.plan.followUp, ...patch } } } : s)),

  canSend: () => {
    const p = get().plan;
    return !!p && p.medicines.length > 0 && p.medicines.every((m) => m.status !== 'amber' && m.status !== 'red');
  },

  send: () => {
    const s = get();
    if (!s.plan) return { ok: false, reason: 'No plan yet' };
    if (!s.canSend()) return { ok: false, reason: 'A card still needs a tap' };
    const plan: Plan = {
      medicines: s.plan.medicines.map((m) => ({ ...m, status: 'confirmed' })),
      followUp: { ...s.plan.followUp, status: 'confirmed' },
    };
    const at = VISIT_AT + 2;
    const str = strings(patientFor(s.lang).lang);
    set({
      phase: 'sent',
      plan,
      sentPlan: plan,
      sentVisit: s.visit,
      clock: Math.max(s.clock, at),
      doses: doseSchedule(plan, VISIT_AT),
      messages: [
        ...s.messages,
        { id: uid('m'), at, from: 'doctor', kind: 'voice', text: s.visit?.text, audioUrl: s.visit?.audioUrl, durationSec: s.visit?.durationSec },
      ],
    });
    later(450, () => get().addMessage({ at, from: 'doctor', kind: 'plan' }));
    later(1100, () => get().addMessage({ at, from: 'sollu', kind: 'text', text: str.willRemind }));
    later(1900, () => set({ phase: 'idle', source: null, words: [], plan: null, visit: null }));
    return { ok: true };
  },

  setPatientRec: (patientRec) => set({ patientRec, patientWords: [] }),
  setPatientWords: (patientWords) => set({ patientWords }),

  addMessage: (m) => {
    const id = uid('m');
    set((s) => ({ messages: [...s.messages, { ...m, id, at: m.at ?? s.clock }] }));
    return id;
  },

  updateDose: (id, patch) => set((s) => ({ doses: s.doses.map((d) => (d.id === id ? { ...d, ...patch } : d)) })),

  // Fast-forward. Only the latest due dose gets a check-in; doses skipped over by the jump are
  // logged as taken (the demo clock compresses time; we don't ask about each one).
  advanceTo: (minutes) => {
    const s = get();
    const due = s.doses.filter((d) => d.status === 'upcoming' && d.at <= minutes);
    const ask = due[due.length - 1];
    set({
      clock: Math.max(s.clock, minutes),
      doses: s.doses.map((d) => (d === ask ? { ...d, status: 'asked' } : due.includes(d) ? { ...d, status: 'taken' } : d)),
      messages: ask ? [...s.messages, { id: uid('m'), at: ask.at, from: 'sollu', kind: 'reminder', doseId: ask.id }] : s.messages,
    });
    return ask ? [ask] : [];
  },

  addFlag: (f) => {
    set((s) => ({ flags: [{ ...f, id: uid('f'), at: s.clock, seen: false }, ...s.flags] }));
    // Bring it to the doctor's attention when they're not mid-visit.
    later(900, () => get().phase === 'idle' && set({ tab: 'followups' }));
  },
  setFlagSeen: (id) => set((s) => ({ flags: s.flags.map((f) => (f.id === id ? { ...f, seen: true } : f)) })),

  reset: () => {
    epoch++;
    set({ ...initial() });
  },
}));

export function fmtTime(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m % 60).padStart(2, '0')}`;
}
export const fmtTimeAmPm = (min: number) => `${fmtTime(min)} ${(min % 1440) / 60 >= 12 ? 'PM' : 'AM'}`;
export const dayOf = (min: number) => Math.floor(min / 1440);

/** Weekday label for day n after today. */
export function dayLabel(n: number, today = new Date()): string {
  if (n === 0) return 'Today';
  const d = new Date(today);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-GB', { weekday: 'short' });
}
