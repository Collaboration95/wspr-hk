// Patient Q&A from confirmed cards only. STUB: owned by the logic agent.
import type { PatientAnswer, Plan } from './types';

export function answerQuestion(_q: string, _plan: Plan): PatientAnswer {
  return { kind: 'unclear', reply: 'Sariya kekkala, innoru thadava kelunga.' };
}
