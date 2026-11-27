// Patient Q&A answered STRICTLY from confirmed cards only (zero invention, zero TTS).
// Returns which confirmed card and which word-index sourceSpan to play from the doctor's own voice recording.
// Unsafe/out-of-plan questions → "Clinic-க்கு call பண்ணுங்க"; red flags → 108.

import { drugByName, unitOf } from './drugs';
import {
  cleanToken,
  matchDrug,
  stripCaseSuffix,
  type ParsedFollowUpCard,
  type ParsedMedicineCard,
  type SourceSpan,
} from './parser';
import type { MedicineCard, PatientAnswer, Plan, Timing } from './types';

export type AnswerField =
  | 'name'
  | 'strengthMg'
  | 'dose'
  | 'timing'
  | 'food'
  | 'durationDays'
  | 'tests'
  | 'followUpInDays'
  | 'all';

export interface RichPatientAnswer extends PatientAnswer {
  /** Confirmed card id ('m1', 'm2', ..., or 'followup') whose doctor clip answers this question. */
  cardId?: string;
  /** Which field of the card answered the question. */
  field?: AnswerField;
  /** Inclusive [startWordIndex, endWordIndex] over transcript tokens to slice the doctor's audio clip. */
  sourceSpan?: SourceSpan;
  /** Full card sourceSpan in case the UI prefers playing the entire card's doctor clip. */
  cardSourceSpan?: SourceSpan;
  /** Exact doctor words for the matched card. */
  sourceText?: string;
  /** Present when kind === 'emergency'. */
  emergencyNumber?: '108';
  /** True when the UI should show a Clinic call action. */
  callClinic?: boolean;
}

// ============================================================================
// Safety & intent detectors (Tamil script, Tanglish, Kannada, English)
// ============================================================================

const KANNADA_RE = /[\u0C80-\u0CFF]/;

const EMERGENCY_PATTERNS: RegExp[] = [
  // Chest pain / tightness
  /chest\s*(?:pain|tight|pressure|heavy|ache)|heart\s*(?:pain|attack)/i,
  /நெஞ்சு\s*(?:வலி|வலிக்கிது|இறுக்குது|அழுத்துது|பிடிக்குது)/,
  /nenju\s*(?:vali|valikkudhu|irukkudhu)/i,
  /ಎದೆ\s*ನೋವು|ede\s*novu/i,
  /seene\s*mein\s*dard/i,
  // Breathing difficulty
  /can'?t\s*breathe|cannot\s*breathe|breathing\s*(?:problem|difficulty|hard|trouble)|breathless|short(?:ness)?\s*of\s*breath/i,
  /மூச்சு\s*(?:விட\s*கஷ்டம்|திணறல்|முட்டுது|வரல|இழுக்குது|வாங்குது)/,
  /moochu\s*(?:vida\s*kashtam|thinaral|muttudhu|varala)/i,
  /ಉಸಿರಾಟ\s*(?:ಕಷ್ಟ|ತೊಂದರೆ)|usirata\s*kashta/i,
  // Unconscious / fainting / seizure / stroke / severe bleeding
  /unconscious|faint(?:ed|ing)?|passed\s*out|collapsed|not\s*waking|seizure|fits|stroke|heavy\s*bleeding/i,
  /மயக்கம்|மயங்கி|சுயநினைவு\s*(?:இல்ல|இல்லை)|வலிப்பு|ரத்தம்\s*அதிகமா/,
  /mayakkam|mayangi|valippu/i,
  /ಪ್ರಜ್ಞೆ\s*ತಪ್ಪಿದೆ|ಮೂರ್ಛೆ|ತಲೆ\s*ತಿರುಗಿ\s*ಬಿದ್ದರು|prajne\s*tappide/i,
  // Severe allergic swelling
  /(?:face|throat|lips|tongue)\s*swelling|முகம்\s*வீக்கம்|தொண்டை\s*வீக்கம்/i,
];

const REFER_CLINICAL_PATTERNS: RegExp[] = [
  // Stopping / changing / doubling / missing dose
  /\b(?:stop|skip|missed|miss|double|half|change|reduce|increase)\b/i,
  /நிறுத்தலாமா|நிறுத்திடலாமா|விட்டுடலாமா|விட்டா|மறந்துட்டேன்|ரெண்டு\s*போடலாமா|மாத்தலாமா|குறைக்கலாமா|அதிகமா/,
  /niruthalama|vittudalama|marandhutten|maranthuten|maathalama/i,
  /ನಿಲ್ಲಿಸಬಹುದಾ|ಬಿಡಬಹುದಾ|ಮರೆತುಹೋಯಿತು/i,
  // Side effects / symptoms (non-emergency)
  /\b(?:dizzy|dizziness|giddy|vomit|vomiting|nausea|rash|itch|itching|swelling|headache|stomach\s*pain|diarrh?ea|loose\s*motion|side\s*effect|allergy|fever)\b/i,
  /தல(?:ை)?\s*(?:சுத்துது|சுத்தல்|வலி)|வாந்தி|குமட்டல்|அரிப்பு|வீக்கம்|வயி(?:று|ற்று)\s*வலி|பக்க\s*விளைவு|காய்ச்சல்|வலி\s*இருக்கு|சரியில்ல/,
  /thala(?:i)?\s*(?:suththudhu|suthudhu|suthal|vali)|vaanthi|arippu|vayiru\s*vali/i,
  /ತಲೆ\s*ಸುತ್ತು|ವಾಂತಿ|ಹೊಟ್ಟೆ\s*ನೋವು|ತುರಿಕೆ/i,
  // Interactions / diet / alcohol / other medicines / pregnancy
  /\b(?:alcohol|drink|beer|wine|coffee|tea|milk|curd|banana|other\s*(?:tablet|medicine)|another\s*(?:tablet|medicine)|pregnant|breastfeed)\b/i,
  /பால்|காபி|டீ|வேற\s*மாத்திரை|மத்த\s*மாத்திரை|மது|கர்ப்பம்/,
  /vera\s*maathirai|matha\s*maathirai/i,
];

const FOOD_Q_RE =
  /food|meal|eat|eating|before|after|empty\s*stomach|சாப்பாட்டுக்கு|சாப்பிட்டுட்டு|சாப்பிட்ட|முன்னாடி|முன்னாடியா|அப்புறம்|அப்புறமா|பின்னாடி|பின்னாடியா|வெறும்\s*வயி|saapaat|munnadi|pinnadi|apram|ಊಟದ|ಮೊದಲು|ನಂತರ|ಖಾಲಿ\s*ಹೊಟ್ಟೆ/i;

const TIMING_Q_RE =
  /when|what\s*time|which\s*(?:tablet|medicine|pill)|morning|afternoon|night|எப்போ|எப்ப|எந்த\s*நேரம்|எந்த\s*மாத்திரை|காலை|காலையில|மதியம்|ராத்திரி|இரவு|நைட்|eppo|endha\s*maathirai|kaalai|raathiri|ಯಾವಾಗ|ಯಾವ\s*ಮಾತ್ರೆ|ಬೆಳಿಗ್ಗೆ|ಮಧ್ಯಾಹ್ನ|ರಾತ್ರಿ/i;

const DOSE_Q_RE =
  /how\s*many\s*(?:tablet|pill|dose)?|dose|mg|strength|எத்தனை\s*(?:மாத்திரை|டேப்லெட்)?|எவ்வளவு\s*(?:மாத்திரை|போடணும்)?|ethana|evlo|ಎಷ್ಟು\s*ಮಾತ್ರೆ/i;

const DURATION_Q_RE =
  /how\s*(?:long|many\s*(?:days|weeks|months))|duration|days|weeks|months|எத்தனை\s*(?:நாள்|வாரம்|மாசம்)|எவ்வளவு\s*நாள்|எதுவரைக்கும்|evlo\s*naal|ethana\s*naal|ಎಷ್ಟು\s*(?:ದಿನ|ವಾರ|ತಿಂಗಳು)/i;

const PURPOSE_Q_RE =
  /what\s*(?:is|for)|why|purpose|எதுக்கு|எதற்காக|என்ன\s*(?:மாத்திரை|மருந்து)|edukku|edharkku|enna\s*maathirai|ಯಾವುದಕ್ಕೆ|ಏಕೆ/i;

const TEST_Q_RE =
  /\b(?:test|tests|sugar\s*test|hba1c|blood\s*test|ecg|scan|lab|report)\b|டெஸ்ட்|பரிசோதனை|ಟೆಸ್ಟ್/i;

const FOLLOWUP_Q_RE =
  /\b(?:review|follow[- ]?up|next\s*visit|come\s*back|visit\s*again)\b|திரும்ப\s*(?:வரணும்|வாங்க)|எப்போ\s*வரணும்|அடுத்த\s*(?:முறை|விசிட்)|eppo\s*varanum|thirumba|ಯಾವಾಗ\s*ಬರಬೇಕು|ಮತ್ತೆ\s*ಬರಬೇಕು/i;

const ALL_LIST_Q_RE =
  /all\s*(?:tablet|medicine)|list|எல்லா\s*மாத்திரை|என்னென்ன\s*மாத்திரை|enna\s*ellaam/i;

// ============================================================================
// Helpers
// ============================================================================

export function isEmergencyText(text: string): boolean {
  return EMERGENCY_PATTERNS.some((re) => re.test(text));
}

function timingSlotInQuestion(q: string): Timing | null {
  const tokens = q.split(/\s+/).map((w) => stripCaseSuffix(cleanToken(w)));
  for (const t of tokens) {
    if (/^(morning|காலை|காலையில|காலையில்|kaalai|kaalaiyila|ಬೆಳಿಗ್ಗೆ|ಬೆಳಗ್ಗೆ)$/.test(t)) return 'morning';
    if (/^(afternoon|மதியம்|மதியானம்|madhiyam|ಮಧ್ಯಾಹ್ನ)$/.test(t)) return 'afternoon';
    if (/^(night|evening|ராத்திரி|இரவு|நைட்|நைட்டு|raathiri|iravu|ರಾತ್ರಿ|ಸಂಜೆ)$/.test(t)) return 'night';
  }
  return null;
}

function formatTimingTa(timing: Timing[], isKn: boolean): string {
  if (timing.length === 0) return '';
  if (isKn) {
    const map: Record<Timing, string> = { morning: 'ಬೆಳಿಗ್ಗೆ', afternoon: 'ಮಧ್ಯಾಹ್ನ', night: 'ರಾತ್ರಿ' };
    return timing.map((t) => map[t]).join(', ');
  }
  const map: Record<Timing, string> = { morning: 'காலை', afternoon: 'மதியம்', night: 'night' };
  return timing.map((t) => map[t]).join(', ');
}

function formatFoodTa(food: MedicineCard['food'], isKn: boolean): string {
  if (isKn) {
    if (food === 'before') return 'ಊಟದ ಮೊದಲು';
    if (food === 'after') return 'ಊಟದ ನಂತರ';
    return 'ಊಟದ ಮೊದಲು ಅಥವಾ ನಂತರ';
  }
  if (food === 'before') return 'சாப்பாட்டுக்கு முன்னாடி';
  if (food === 'after') return 'சாப்பாட்டுக்கு அப்புறம்';
  return 'சாப்பாட்டுக்கு முன்னாடியோ அப்புறமோ';
}

function formatDaysTa(days: number, isKn: boolean): string {
  if (isKn) {
    if (days === 30) return '1 ತಿಂಗಳು (30 ದಿನ)';
    if (days % 7 === 0 && days >= 7) return `${days / 7} ವಾರ (${days} ದಿನ)`;
    return `${days} ದಿನ`;
  }
  if (days === 30) return 'ஒரு மாசம் (30 நாள்)';
  if (days % 7 === 0 && days >= 7) return `${days / 7} வாரம் (${days} நாள்)`;
  return `${days} நாள்`;
}

/** Find if the patient explicitly named a medicine (whether in confirmed plan or not). */
function detectMentionedDrug(
  q: string,
  confirmedMeds: ParsedMedicineCard[],
): { confirmed?: ParsedMedicineCard; unknownDrugName?: string } {
  const lower = q.toLowerCase();

  // 1. Direct match against confirmed medicines (name, catalog aliases, purpose)
  for (const m of confirmedMeds) {
    if (lower.includes(m.name.toLowerCase())) return { confirmed: m };
    const entry = drugByName(m.name);
    if (entry) {
      for (const alias of entry.aliases) {
        if (alias.length >= 4 && lower.includes(alias.toLowerCase())) {
          return { confirmed: m };
        }
      }
    }
  }

  // 2. Match by common purpose words ("BP tablet" / "sugar tablet" / "சுகர் மாத்திரை")
  if (/\bbp\b|ரத்த\s*அழுத்தம்/i.test(q)) {
    const bpMed = confirmedMeds.find((m) => drugByName(m.name)?.purposeEn.toLowerCase().includes('bp'));
    if (bpMed) return { confirmed: bpMed };
  }
  if (/\bsugar\b|சுகர்|சர்க்கரை/i.test(q) && !TEST_Q_RE.test(q)) {
    const sugarMed = confirmedMeds.find((m) => drugByName(m.name)?.purposeEn.toLowerCase().includes('sugar'));
    if (sugarMed) return { confirmed: sugarMed };
  }
  if (/\bcholesterol\b|கொலஸ்ட்ரால்/i.test(q)) {
    const cholMed = confirmedMeds.find((m) => drugByName(m.name)?.purposeEn.toLowerCase().includes('cholesterol'));
    if (cholMed) return { confirmed: cholMed };
  }

  // 3. Check every token against the full drug catalog to catch questions about medicines NOT in confirmed plan!
  const tokens = q.split(/\s+/).map((w) => stripCaseSuffix(cleanToken(w))).filter((w) => w.length >= 4);
  for (const tok of tokens) {
    if (/^(night|morning|afternoon|tablet|tablets|before|after|food|sugar|test|review|week|month|days|many|when|what|this|that|with|from|take|call|clinic|pain|fever)$/i.test(tok)) {
      continue;
    }
    const res = matchDrug(tok);
    if (res.best && res.best.score >= 0.85) {
      const inPlan = confirmedMeds.find((m) => m.name.toLowerCase() === res.best!.drug.name.toLowerCase());
      if (inPlan) return { confirmed: inPlan };
      return { unknownDrugName: res.best.drug.name };
    }
  }

  return {};
}

function buildSuggestions(confirmedMeds: ParsedMedicineCard[], confirmedFollowUp: ParsedFollowUpCard | null, isKn: boolean): string[] {
  const out: string[] = [];
  const night = confirmedMeds.find((m) => m.timing.includes('night'));
  const morning = confirmedMeds.find((m) => m.timing.includes('morning'));
  if (isKn) {
    if (night) out.push('ರಾತ್ರಿ ಮಾತ್ರೆ ಊಟದ ಮೊದಲೋ ನಂತರವೋ?');
    if (morning) out.push('ಬೆಳಿಗ್ಗೆ ಯಾವ ಮಾತ್ರೆ ತಗೊಳ್ಳಬೇಕು?');
    if (confirmedFollowUp?.tests.length) out.push('ಯಾವ test ಮಾಡಿಸಬೇಕು?');
    else out.push('ಎಷ್ಟು ದಿನ ಮಾತ್ರೆ ತಗೊಳ್ಳಬೇಕು?');
    return out.slice(0, 3);
  }
  if (night) out.push('Night tablet சாப்பாட்டுக்கு முன்னாடியா அப்புறமா?');
  if (morning) out.push('காலையில எந்த மாத்திரை சாப்பிடணும்?');
  if (confirmedFollowUp?.tests.length) out.push('என்ன test எடுக்கணும்?');
  else out.push('எத்தனை நாள் மாத்திரை சாப்பிடணும்?');
  return out.slice(0, 3);
}

// ============================================================================
// Main answerQuestion
// ============================================================================

/**
 * Answer a patient's spoken question strictly from CONFIRMED cards in `plan`.
 * Never invents medical advice and never leaks unconfirmed cards.
 * Returns `cardId` and `sourceSpan` so the UI plays the doctor's own audio clip.
 */
export function answerQuestion(q: string, plan: Plan): RichPatientAnswer {
  const text = q.trim();
  const isKn = KANNADA_RE.test(text);

  if (!text) {
    return {
      kind: 'unclear',
      reply: isKn ? 'ಸರಿಯಾಗಿ ಕೇಳಿಸಲಿಲ್ಲ ಅಮ್ಮ, ಇನ್ನೊಮ್ಮೆ ಕೇಳಿ.' : 'சரியா கேக்கல அம்மா, இன்னொரு தடவை கேளுங்க.',
    };
  }

  // 1. Emergency red flags ALWAYS win (even if plan is empty/unconfirmed)
  if (isEmergencyText(text)) {
    return {
      kind: 'emergency',
      reply: isKn
        ? 'ಇದು ತುರ್ತು ಪರಿಸ್ಥಿತಿ! ತಕ್ಷಣ hospital-ಗೆ ಹೋಗಿ · 108-ಗೆ call ಮಾಡಿ.'
        : 'இது அவசர நிலை! உடனே hospital-க்கு போங்க · 108-க்கு call பண்ணுங்க.',
      emergencyNumber: '108',
      callClinic: true,
    };
  }

  // 2. Clinical judgment / unsafe topics → always refer to clinic
  if (REFER_CLINICAL_PATTERNS.some((re) => re.test(text))) {
    return {
      kind: 'refer',
      reply: isKn
        ? 'ಇದರ ಬಗ್ಗೆ doctor ಬಳಿ ಕೇಳುವುದು ಒಳ್ಳೆಯದು. Clinic-ಗೆ call ಮಾಡಿ.'
        : 'இதை பத்தி doctor-கிட்ட கேக்குறது நல்லது அம்மா. Clinic-க்கு call பண்ணுங்க.',
      callClinic: true,
    };
  }

  // 3. Restrict strictly to CONFIRMED cards
  const confirmedMeds = (plan.medicines as ParsedMedicineCard[]).filter((m) => m.status === 'confirmed');
  const confirmedFollowUp =
    plan.followUp?.status === 'confirmed' ? (plan.followUp as ParsedFollowUpCard) : null;

  if (confirmedMeds.length === 0 && !confirmedFollowUp) {
    return {
      kind: 'refer',
      reply: isKn
        ? 'ಇನ್ನೂ doctor plan confirm ಆಗಿಲ್ಲ. Clinic-ಗೆ call ಮಾಡಿ.'
        : 'இன்னும் doctor plan confirm ஆகல. Clinic-க்கு call பண்ணுங்க.',
      callClinic: true,
    };
  }

  // 4. Did the patient ask about a specific medicine?
  const mentioned = detectMentionedDrug(text, confirmedMeds);
  if (mentioned.unknownDrugName) {
    return {
      kind: 'refer',
      reply: isKn
        ? `${mentioned.unknownDrugName} ಈ plan-ನಲ್ಲಿ ಇಲ್ಲ. Clinic-ಗೆ call ಮಾಡಿ.`
        : `${mentioned.unknownDrugName} இந்த confirmed plan-ல இல்ல அம்மா. Clinic-க்கு call பண்ணுங்க.`,
      callClinic: true,
    };
  }

  // 5. Tests / Follow-up questions
  const askingTest = TEST_Q_RE.test(text);
  const askingFollowUp = FOLLOWUP_Q_RE.test(text);
  if (askingTest || askingFollowUp) {
    if (!confirmedFollowUp) {
      return {
        kind: 'refer',
        reply: isKn
          ? 'Test / review விவரம் confirm ஆகಿಲ್ಲ. Clinic-ಗೆ call ಮಾಡಿ.'
          : 'Test மற்றும் review விவரம் இன்னும் confirm ஆகல. Clinic-க்கு call பண்ணுங்க.',
        callClinic: true,
      };
    }

    if (askingTest && confirmedFollowUp.tests.length > 0) {
      const testList = confirmedFollowUp.tests.join(', ');
      const when =
        confirmedFollowUp.followUpInDays != null
          ? ` (${formatDaysTa(confirmedFollowUp.followUpInDays, isKn)})`
          : '';
      return {
        kind: 'answer',
        reply: isKn
          ? `Doctor ಹೇಳಿರುವ test: ${testList}${when}.`
          : `Doctor சொன்ன test: ${testList}${when}.`,
        cardId: 'followup',
        field: 'tests',
        sourceSpan: confirmedFollowUp.fieldSpans?.tests ?? confirmedFollowUp.sourceSpan,
        cardSourceSpan: confirmedFollowUp.sourceSpan,
        sourceText: confirmedFollowUp.sourceText,
      };
    }

    if (askingFollowUp && confirmedFollowUp.followUpInDays != null) {
      const when = formatDaysTa(confirmedFollowUp.followUpInDays, isKn);
      return {
        kind: 'answer',
        reply: isKn ? `${when} ನಂತರ review-ಗೆ ಬನ್ನಿ.` : `${when} கழிச்சு review-க்கு வாங்க அம்மா.`,
        cardId: 'followup',
        field: 'followUpInDays',
        sourceSpan: confirmedFollowUp.fieldSpans?.followUpInDays ?? confirmedFollowUp.sourceSpan,
        cardSourceSpan: confirmedFollowUp.sourceSpan,
        sourceText: confirmedFollowUp.sourceText,
      };
    }

    return {
      kind: 'refer',
      reply: isKn
        ? 'ಈ ವಿவரம் plan-ನಲ್ಲಿ ಇಲ್ಲ. Clinic-ಗೆ call ಮಾಡಿ.'
        : 'இந்த விவரம் plan-ல இல்ல அம்மா. Clinic-க்கு call பண்ணுங்க.',
      callClinic: true,
    };
  }

  // 6. Pick the target confirmed medicine (by explicit mention, timing slot, or single-med fallback)
  const slot = timingSlotInQuestion(text);
  const slotMeds = slot ? confirmedMeds.filter((m) => m.timing.includes(slot)) : [];
  let target: ParsedMedicineCard | undefined = mentioned.confirmed ?? slotMeds[0];

  const askingFood = FOOD_Q_RE.test(text);
  const askingDuration = DURATION_Q_RE.test(text);
  const askingDose = DOSE_Q_RE.test(text);
  const askingPurpose = PURPOSE_Q_RE.test(text);
  const askingTiming = TIMING_Q_RE.test(text);

  if (!target && askingFood) {
    target = confirmedMeds.find((m) => m.food !== 'any') ?? confirmedMeds[0];
  }
  if (!target && confirmedMeds.length === 1) {
    target = confirmedMeds[0];
  }

  // 7. Food relation question (e.g. "அ... night tablet சாப்பாட்டுக்கு முன்னாடியா இல்லை அப்புறமா?")
  if (askingFood && target) {
    const slotLabel = target.timing.length > 0 ? ` (${formatTimingTa(target.timing, isKn)})` : '';
    const foodLabel = formatFoodTa(target.food, isKn);
    return {
      kind: 'answer',
      reply: isKn
        ? `${target.name}${slotLabel} — ${foodLabel} ತಗೊಳ್ಳಿ.`
        : `${target.name}${slotLabel} — ${foodLabel} சாப்பிடணும்.`,
      cardId: target.id,
      field: 'food',
      sourceSpan: target.fieldSpans?.food ?? target.sourceSpan,
      cardSourceSpan: target.sourceSpan,
      sourceText: target.sourceText,
    };
  }

  // 8. Duration question ("எத்தனை நாள் சாப்பிடணும்?")
  if (askingDuration) {
    const withDur = target ?? confirmedMeds.find((m) => m.durationDays != null);
    if (withDur && withDur.durationDays != null) {
      const durText = formatDaysTa(withDur.durationDays, isKn);
      return {
        kind: 'answer',
        reply: isKn
          ? `${withDur.name} — ${durText} ತಗೊಳ್ಳಬೇಕು.`
          : `${withDur.name} — ${durText} சாப்பிடணும் அம்மா.`,
        cardId: withDur.id,
        field: 'durationDays',
        sourceSpan: withDur.fieldSpans?.durationDays ?? withDur.sourceSpan,
        cardSourceSpan: withDur.sourceSpan,
        sourceText: withDur.sourceText,
      };
    }
    return {
      kind: 'refer',
      reply: isKn
        ? 'ಎಷ್ಟು ದಿನ ತಗೊಳ್ಳಬೇಕು ಅಂತ ಇಲ್ಲಿ ಇಲ್ಲ. Clinic-ಗೆ call ಮಾಡಿ.'
        : 'எத்தனை நாள் சாப்பிடணும்னு இங்க இல்ல அம்மா. Clinic-க்கு call பண்ணுங்க.',
      callClinic: true,
    };
  }

  // 9. Dose / strength question ("எத்தனை மாத்திரை?")
  if (askingDose && target) {
    const strPart = target.strengthMg != null ? ` ${target.strengthMg} ${unitOf(target.name)}` : '';
    return {
      kind: 'answer',
      reply: isKn
        ? `${target.name}${strPart} — ಒಂದು ಸಲಕ್ಕೆ ${target.dose} ಮಾತ್ರೆ.`
        : `${target.name}${strPart} — ஒரு வேளைக்கு ${target.dose} மாத்திரை சாப்பிடணும்.`,
      cardId: target.id,
      field: 'dose',
      sourceSpan: target.fieldSpans?.dose ?? target.fieldSpans?.strengthMg ?? target.sourceSpan,
      cardSourceSpan: target.sourceSpan,
      sourceText: target.sourceText,
    };
  }

  // 10. Purpose question ("இந்த மாத்திரை எதுக்கு?")
  if (askingPurpose && target) {
    const entry = drugByName(target.name);
    if (entry) {
      return {
        kind: 'answer',
        reply: isKn
          ? `${target.name} — ${entry.purposeEn}.`
          : `${target.name} — ${entry.purposeTa}.`,
        cardId: target.id,
        field: 'name',
        sourceSpan: target.fieldSpans?.name ?? target.sourceSpan,
        cardSourceSpan: target.sourceSpan,
        sourceText: target.sourceText,
      };
    }
  }

  // 11. Timing / "which tablet in the morning/night?" question
  if (askingTiming || slot) {
    if (slot && !mentioned.confirmed) {
      if (slotMeds.length > 0) {
        const first = slotMeds[0];
        const summary = slotMeds
          .map((m) => {
            const food = m.food !== 'any' ? ` (${formatFoodTa(m.food, isKn)})` : '';
            return `${m.name} ${m.dose} மாத்திரை${food}`;
          })
          .join(', ');
        return {
          kind: 'answer',
          reply: isKn
            ? `${formatTimingTa([slot], true)}: ${slotMeds.map((m) => `${m.name} (${m.dose})`).join(', ')}.`
            : `${formatTimingTa([slot], false)}: ${summary}.`,
          cardId: first.id,
          field: 'timing',
          sourceSpan: first.fieldSpans?.timing ?? first.sourceSpan,
          cardSourceSpan: first.sourceSpan,
          sourceText: first.sourceText,
        };
      }
      return {
        kind: 'answer',
        reply: isKn
          ? `${formatTimingTa([slot], true)} ಯಾವುದೇ ಮಾತ್ರೆ ಇಲ್ಲ.`
          : `${formatTimingTa([slot], false)} எந்த மாத்திரையும் இல்ல அம்மா.`,
        cardId: confirmedMeds[0]?.id,
        field: 'timing',
        sourceSpan: confirmedMeds[0]?.sourceSpan,
        cardSourceSpan: confirmedMeds[0]?.sourceSpan,
      };
    }

    if (target && target.timing.length > 0) {
      const when = formatTimingTa(target.timing, isKn);
      const food = target.food !== 'any' ? ` · ${formatFoodTa(target.food, isKn)}` : '';
      return {
        kind: 'answer',
        reply: isKn
          ? `${target.name} — ${when}${food} (${target.dose} ಮಾತ್ರೆ).`
          : `${target.name} — ${when}${food} (${target.dose} மாத்திரை).`,
        cardId: target.id,
        field: 'timing',
        sourceSpan: target.fieldSpans?.timing ?? target.sourceSpan,
        cardSourceSpan: target.sourceSpan,
        sourceText: target.sourceText,
      };
    }
  }

  // 12. General medicine list question or direct mention of a confirmed medicine
  if ((ALL_LIST_Q_RE.test(text) || mentioned.confirmed) && confirmedMeds.length > 0) {
    const list = mentioned.confirmed ? [mentioned.confirmed] : confirmedMeds;
    const primary = list[0];
    const lines = list.map((m) => {
      const when = m.timing.length > 0 ? formatTimingTa(m.timing, isKn) : '';
      const food = m.food !== 'any' ? formatFoodTa(m.food, isKn) : '';
      return [m.name, when, food].filter(Boolean).join(' · ');
    });
    return {
      kind: 'answer',
      reply: lines.join(' / '),
      cardId: primary.id,
      field: 'all',
      sourceSpan: primary.sourceSpan,
      cardSourceSpan: primary.sourceSpan,
      sourceText: primary.sourceText,
    };
  }

  // 13. Unclear → return helpful Tamil/Kannada suggestions
  return {
    kind: 'unclear',
    reply: isKn
      ? 'ಸರಿಯಾಗಿ ಅರ್ಥವಾಗಲಿಲ್ಲ ಅಮ್ಮ, ಇನ್ನೊಮ್ಮೆ ಕೇಳಿ.'
      : 'சரியா புரியல அம்மா, இன்னொரு தடவை கேளுங்க.',
    suggestions: buildSuggestions(confirmedMeds, confirmedFollowUp, isKn),
  };
}
