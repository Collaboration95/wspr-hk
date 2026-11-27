// Patient-phone UI state that the shared visit store does not need: the call queue for the
// follow-up agent, what is being spoken/played, and per-message extras (refer/emergency, understanding).
import { create } from 'zustand';
import type { DoseEvent, PatientAnswer } from '../../shared/types';
import { useStore } from '../store';

export type CallItem =
  | { id: string; type: 'dose'; doseIds: string[] }
  | { id: string; type: 'day3' };

export interface MsgMeta {
  answerKind?: PatientAnswer['kind'];
  understood?: boolean | null; // Day 3 check result on the Sollu reply bubble
}

interface PatientUi {
  calls: CallItem[]; // calls[0] is on screen
  speakingId: string | null; // which bubble is being spoken (for the speaker animation)
  playingId: string | null; // doctor voice note being played
  progress: number; // 0..1 for playingId
  meta: Record<string, MsgMeta>;
  emergency: boolean;
  enqueue(c: Omit<CallItem, 'id'> & { doseIds?: string[] }): void;
  finishCall(): void;
  setSpeaking(id: string | null): void;
  setPlaying(id: string | null, progress?: number): void;
  setMeta(id: string, m: MsgMeta): void;
  setEmergency(on: boolean): void;
  reset(): void;
}

let n = 0;
const blank = { calls: [] as CallItem[], speakingId: null, playingId: null, progress: 0, meta: {}, emergency: false };

export const usePatientUi = create<PatientUi>((set) => ({
  ...blank,
  enqueue: (c) =>
    set((s) => {
      const item: CallItem =
        c.type === 'dose' ? { id: `call_${n++}`, type: 'dose', doseIds: c.doseIds ?? [] } : { id: `call_${n++}`, type: 'day3' };
      return { calls: [...s.calls, item] };
    }),
  finishCall: () => set((s) => ({ calls: s.calls.slice(1) })),
  setSpeaking: (speakingId) => set({ speakingId }),
  setPlaying: (playingId, progress = 0) => set({ playingId, progress }),
  setMeta: (id, m) => set((s) => ({ meta: { ...s.meta, [id]: { ...s.meta[id], ...m } } })),
  setEmergency: (emergency) => set({ emergency }),
  reset: () => set({ ...blank }),
}));

// "Reset demo" clears the shared store; clear ours with it.
useStore.subscribe((s, prev) => {
  if (prev.messages.length > 0 && s.messages.length === 0) usePatientUi.getState().reset();
});

/** Ring for the doses that just became due. Only the latest time slot rings; older ones stay
 *  'asked' and show as missed check-ins with a call-back button in the chat. */
export function ringForDue(due: DoseEvent[]) {
  if (!due.length) return;
  const latest = Math.max(...due.map((d) => d.at));
  usePatientUi.getState().enqueue({ type: 'dose', doseIds: due.filter((d) => d.at === latest).map((d) => d.id) });
}

export const fmtTime = (min: number) => {
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

export const dayLabel = (min: number) => {
  const d = Math.floor(min / 1440);
  return d === 0 ? 'Today' : `Day ${d + 1}`;
};

// Dev-only handle for poking the demo from the console: window.__sollu.useStore.getState()...
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __sollu?: object }).__sollu = { useStore, usePatientUi };
}
