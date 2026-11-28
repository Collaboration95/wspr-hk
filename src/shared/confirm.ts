// Doctor read-back + spoken confirmation / "Say a fix" interpreter (no TTS, pure logic).
// Supports Tamil, Hindi, Kannada, Tanglish, and English.

import { unitOf } from './drugs';
import { matchDrug, parsePlan, STRONG_MATCH_SCORE } from './parser';
import type { ConfirmAction, FollowUpCard, MedicineCard, Timing } from './types';

const TIMING_TA: Record<Timing, string> = {
  morning: 'காலை',
  afternoon: 'மதியம்',
  night: 'night',
};

const FOOD_TA = {
  before: 'சாப்பாட்டுக்கு முன்னாடி',
  after: 'சாப்பாட்டுக்கு அப்புறம்',
  any: '',
};

/** Short read-back prompt for a card (text summary; never TTS in Round 2). */
export function readBack(card: MedicineCard | FollowUpCard): string {
  if ('name' in card) {
    if (card.status === 'amber' && card.candidates.length >= 2) {
      return `${card.candidates[0]}-ஆ, ${card.candidates[1]}-ஆ? First-ஆ, second-ஆ?`;
    }
    const parts: string[] = [card.name];
    if (card.strengthMg != null) parts[0] += ` ${card.strengthMg} ${unitOf(card.name)}`;
    if (card.timing.length > 0) parts.push(card.timing.map((t) => TIMING_TA[t]).join(', '));
    parts.push(`${card.dose} tablet`);
    if (card.food !== 'any') parts.push(FOOD_TA[card.food]);
    if (card.durationDays != null) parts.push(`${card.durationDays} நாள்`);
    if (card.status === 'red' && card.issues[0]) {
      return `கவனம்: ${card.issues[0]}. மாற்றணுமா?`;
    }
    return `${parts.join(' · ')}. சரி-ஆ?`;
  }

  const parts: string[] = [];
  if (card.tests.length > 0) parts.push(card.tests.join(', '));
  if (card.followUpInDays != null) parts.push(`${card.followUpInDays} நாள் கழிச்சு review`);
  if (parts.length === 0) return 'Tests மற்றும் follow-up எதுவும் இல்ல. சரி-ஆ?';
  return `${parts.join(' · ')}. சரி-ஆ?`;
}

const CONFIRM_RE =
  /(?:^|[\s,.!?।])(yes|yeah|yep|correct|ok|okay|right|fine|good|confirm|confirmed|sari|aama|aamam|houdu|haan|theek|சரி|ஆமா|ஆமாம்|கரெக்ட்|ஓகே|ಹೌದು|ಸರಿ|हाँ|हां|ठीक|सही|जी)(?:$|[\s,.!?।])/i;

const NEGATION_RE =
  /(?:^|[\s,.!?।])(no|not|wrong|change|fix|illa|illai|maathu|maathunga|alla|nahi|nahin|இல்ல|இல்லை|தப்பு|மாத்து|மாத்துங்க|வேணாம்|ಅಲ್ಲ|नहीं|नही|गलत|बदलो)(?:$|[\s,.!?।])/i;

const PICK_FIRST_RE = /(?:^|[\s,.!?।])(first|1st|1|one|onnu|modhal|ஒன்னு|ஒண்ணு|முதல்|ಒಂದು|ಮೊದಲ|पहला|पहली|एक)(?:$|[\s,.!?।])/i;
const PICK_SECOND_RE = /(?:^|[\s,.!?।])(second|2nd|2|two|rendu|rendavadhu|ரெண்டு|இரண்டாவது|ಎರಡು|ಎರಡನೇ|दूसरा|दूसरी|दो)(?:$|[\s,.!?।])/i;

/**
 * Interpret a doctor's spoken confirmation, candidate pick, or "Say a fix" utterance
 * (e.g. "Metformin twice a day", "சாப்பாட்டுக்கு முன்னாடி", "ஒரு மாசம்", "first", "சரி", "ठीक है").
 */
export function interpretConfirmation(said: string, card: MedicineCard | FollowUpCard): ConfirmAction {
  const text = said.trim();
  if (!text) return { action: 'unclear', say: 'சரியா கேக்கல, இன்னொரு தடவை சொல்லுங்க.' };

  // 1. Amber candidate picking (by ordinal or by speaking the candidate name)
  if ('name' in card && card.status === 'amber' && card.candidates.length > 0) {
    const lower = text.toLowerCase();
    for (let i = 0; i < card.candidates.length; i++) {
      const cand = card.candidates[i];
      if (lower.includes(cand.toLowerCase())) {
        return { action: 'pick', index: i };
      }
      const m = matchDrug(text);
      if (m.best && m.best.score >= STRONG_MATCH_SCORE && m.best.drug.name.toLowerCase() === cand.toLowerCase()) {
        return { action: 'pick', index: i };
      }
    }
    if (PICK_FIRST_RE.test(text) && !PICK_SECOND_RE.test(text)) {
      return { action: 'pick', index: 0 };
    }
    if (PICK_SECOND_RE.test(text) && card.candidates.length >= 2) {
      return { action: 'pick', index: 1 };
    }
  }

  // 2. Spoken edits ("Say a fix") — check before confirm so "சரி, twice a day மாத்துங்க" applies the patch
  if ('name' in card) {
    const direct = parsePlan(text);
    const hasSpokenDrug = direct.medicines.length > 0;
    const parsed = hasSpokenDrug ? direct : parsePlan(`${card.name} ${text}`);
    const m = parsed.medicines[0];

    const patch: Partial<MedicineCard> = {};
    const changes: string[] = [];

    if (hasSpokenDrug && m && m.name.toLowerCase() !== card.name.toLowerCase() && m.matchScore >= STRONG_MATCH_SCORE) {
      patch.name = m.name;
      changes.push(m.name);
    }
    if (m) {
      if (m.strengthMg !== null && m.strengthMg !== card.strengthMg && m.fieldSpans?.strengthMg !== undefined) {
        patch.strengthMg = m.strengthMg;
        changes.push(`${m.strengthMg} ${unitOf(patch.name ?? card.name)}`);
      }
      if (m.timing.length > 0 && m.fieldSpans?.timing !== undefined) {
        patch.timing = m.timing;
        changes.push(m.timing.map((t) => TIMING_TA[t]).join(' & '));
      }
      if (m.fieldSpans?.food !== undefined && m.food !== 'any') {
        patch.food = m.food;
        changes.push(FOOD_TA[m.food]);
      }
      if (m.fieldSpans?.dose !== undefined && m.dose !== card.dose) {
        patch.dose = m.dose;
        changes.push(`${m.dose} tablet`);
      }
      if (m.fieldSpans?.durationDays !== undefined && m.durationDays !== null) {
        patch.durationDays = m.durationDays;
        changes.push(`${m.durationDays} நாள்`);
      }
    }

    if (Object.keys(patch).length > 0) {
      return {
        action: 'update',
        patch,
        say: `மாத்தியாச்சு: ${changes.join(', ')}. சரி-ஆ?`,
      };
    }
  } else {
    const parsed = parsePlan(text);
    const f = parsed.followUp;
    const patch: Partial<FollowUpCard> = {};
    const changes: string[] = [];

    if (f.tests.length > 0) {
      patch.tests = [...new Set([...card.tests, ...f.tests])];
      changes.push(f.tests.join(', '));
    }
    if (f.followUpInDays !== null) {
      patch.followUpInDays = f.followUpInDays;
      changes.push(`${f.followUpInDays} நாள்`);
    }

    if (Object.keys(patch).length > 0) {
      return {
        action: 'update',
        patch,
        say: `மாத்தியாச்சு: ${changes.join(', ')}. சரி-ஆ?`,
      };
    }
  }

  // 3. Pure confirmation (only when not negated)
  if (CONFIRM_RE.test(text) && !NEGATION_RE.test(text)) {
    return { action: 'confirm' };
  }

  return { action: 'unclear', say: 'சரியா கேக்கல, இன்னொரு தடவை சொல்லுங்க.' };
}
