// Doctor read-back + spoken confirmation. STUB: owned by the logic agent.
import type { ConfirmAction, FollowUpCard, MedicineCard } from './types';

export function readBack(card: MedicineCard | FollowUpCard): string {
  return 'name' in card ? `${card.name}. Correct-a?` : 'Follow-up. Correct-a?';
}

export function interpretConfirmation(said: string, _card: MedicineCard | FollowUpCard): ConfirmAction {
  if (/correct|sari|ok|yes/i.test(said)) return { action: 'confirm' };
  return { action: 'unclear', say: 'Sariya kekkala, innoru thadava sollunga.' };
}
