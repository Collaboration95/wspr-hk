// Follow-up agent logic (pure, no I/O). STUB: owned by the logic agent.
import type { DoseEvent, FollowUpResult, Patient, Plan, Timing } from './types';

export const TIMING_MIN: Record<Timing, number> = { morning: 8 * 60, afternoon: 13 * 60, night: 21 * 60 };

/** Dose events for the next 3 days, starting after the visit time on day 0. */
export function buildDoseSchedule(plan: Plan, visitAt: number): DoseEvent[] {
  const out: DoseEvent[] = [];
  for (let day = 0; day < 3; day++)
    for (const m of plan.medicines)
      for (const t of m.timing) {
        const at = day * 1440 + TIMING_MIN[t];
        if (at <= visitAt) continue;
        out.push({ id: `${m.id}_${day}_${t}`, medicineId: m.id, medicineName: m.name, day, timing: t, at, status: 'upcoming' });
      }
  return out.sort((a, b) => a.at - b.at);
}

export function reminderText(dose: DoseEvent, patient: Patient, _plan: Plan | null): string {
  return `${patient.name} amma, ${dose.medicineName} saapteengala?`;
}

export function classifyFollowUp(words: string, _dose: DoseEvent): FollowUpResult {
  const w = words.toLowerCase();
  if (/saapten|saaptachu|taken|yes|aam/.test(w)) return { intent: 'taken', reply: 'Romba nalladhu!', escalate: false };
  return { intent: 'unclear', reply: 'Sariya kekkala, innoru thadava sollunga.', escalate: false };
}
