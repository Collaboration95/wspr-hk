import { create } from 'zustand';
import type {
  ChatMessage,
  DoseEvent,
  FollowUpCard,
  MedicineCard,
  Patient,
  Plan,
  ProviderConfig,
} from '../shared/types';
import { buildDoseSchedule, reminderText } from '../shared/followup';

export const PATIENT: Patient = { id: 'p1', name: 'Lakshmi', age: 68, lang: 'ta', phone: '+91 98xxx 12345' };
export const DOCTOR = { name: 'Dr. Priya Raman', clinic: 'Raman Family Clinic, Madurai', phone: '0452 2xx xxxx' };

/** Visit happens on day 0 at 10:30. */
export const VISIT_AT = 10 * 60 + 30;

export type DoctorPhase = 'idle' | 'listening' | 'parsing' | 'review' | 'sent';

let seq = 0;
export const uid = (p = 'id') => `${p}_${Date.now().toString(36)}_${(seq++).toString(36)}`;

interface State {
  config: ProviderConfig;
  // doctor side
  phase: DoctorPhase;
  transcript: string;
  doctorAudioUrl: string | null;
  plan: Plan | null;
  // patient side
  messages: ChatMessage[];
  // follow-up agent
  clock: number; // simulated minutes since day-0 00:00
  doses: DoseEvent[];

  setConfig(c: ProviderConfig): void;
  setPhase(p: DoctorPhase): void;
  setTranscript(t: string): void;
  setDoctorAudio(url: string | null): void;
  setPlan(p: Plan | null): void;
  updateMedicine(id: string, patch: Partial<MedicineCard>): void;
  updateFollowUp(patch: Partial<FollowUpCard>): void;
  allConfirmed(): boolean;
  send(): { ok: true } | { ok: false; reason: string };
  addMessage(m: Omit<ChatMessage, 'id' | 'at'> & { at?: number }): string;
  updateDose(id: string, patch: Partial<DoseEvent>): void;
  advanceTo(minutes: number): DoseEvent[]; // returns doses that just became due
  reset(): void;
}

const initial = {
  phase: 'idle' as DoctorPhase,
  transcript: '',
  doctorAudioUrl: null,
  plan: null,
  messages: [] as ChatMessage[],
  clock: VISIT_AT,
  doses: [] as DoseEvent[],
};

export const useStore = create<State>((set, get) => ({
  config: { stt: null, tts: null, llm: null },
  ...initial,

  setConfig: (config) => set({ config }),
  setPhase: (phase) => set({ phase }),
  setTranscript: (transcript) => set({ transcript }),
  setDoctorAudio: (doctorAudioUrl) => set({ doctorAudioUrl }),
  setPlan: (plan) => set({ plan }),

  updateMedicine: (id, patch) =>
    set((s) =>
      s.plan
        ? { plan: { ...s.plan, medicines: s.plan.medicines.map((m) => (m.id === id ? { ...m, ...patch } : m)) } }
        : s,
    ),

  updateFollowUp: (patch) =>
    set((s) => (s.plan ? { plan: { ...s.plan, followUp: { ...s.plan.followUp, ...patch } } } : s)),

  allConfirmed: () => {
    const p = get().plan;
    return !!p && p.medicines.every((m) => m.status === 'confirmed') && p.followUp.status === 'confirmed';
  },

  send: () => {
    const s = get();
    if (!s.plan) return { ok: false, reason: 'No plan yet' };
    if (!s.allConfirmed()) return { ok: false, reason: 'Innum oru card confirm pannala.' };
    const at = s.clock;
    const msgs: ChatMessage[] = [
      { id: uid('m'), at, from: 'doctor', kind: 'voice', text: s.transcript, audioUrl: s.doctorAudioUrl ?? undefined },
      { id: uid('m'), at, from: 'doctor', kind: 'plan' },
    ];
    set({
      phase: 'sent',
      messages: [...s.messages, ...msgs],
      doses: buildDoseSchedule(s.plan, VISIT_AT),
    });
    return { ok: true };
  },

  addMessage: (m) => {
    const id = uid('m');
    set((s) => ({ messages: [...s.messages, { ...m, id, at: m.at ?? s.clock }] }));
    return id;
  },

  updateDose: (id, patch) => set((s) => ({ doses: s.doses.map((d) => (d.id === id ? { ...d, ...patch } : d)) })),

  advanceTo: (minutes) => {
    const s = get();
    const due = s.doses.filter((d) => d.status === 'upcoming' && d.at <= minutes);
    const reminders: ChatMessage[] = due.map((d) => ({
      id: uid('m'),
      at: d.at,
      from: 'sollu',
      kind: 'reminder',
      doseId: d.id,
      text: reminderText(d, PATIENT, s.plan),
    }));
    set({
      clock: Math.max(s.clock, minutes),
      doses: s.doses.map((d) => (due.includes(d) ? { ...d, status: 'asked' } : d)),
      messages: [...s.messages, ...reminders],
    });
    return due;
  },

  reset: () => set({ ...initial }),
}));

export const fmtClock = (min: number) => {
  const day = Math.floor(min / 1440);
  const m = min % 1440;
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${day === 0 ? 'Today' : `Day ${day + 1}`} · ${h12}:${mm} ${ampm}`;
};
