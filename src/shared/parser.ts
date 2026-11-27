// Rule-based plan parser (no keys). STUB: owned by the logic agent.
import type { Plan } from './types';

export function parsePlan(transcript: string): Plan {
  return {
    medicines: [],
    followUp: { id: 'followup', tests: [], followUpInDays: null, sourceText: transcript, status: 'unconfirmed', issues: [] },
  };
}

/** Match names against the medicine list and set matchScore/candidates/status/issues.
 *  Used by both the rule parser and the server's LLM path. */
export function normalizePlan(plan: Plan): Plan {
  return plan;
}
