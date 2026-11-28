// Patient Q&A answered STRICTLY from confirmed cards only (zero invention, zero TTS).
// Supports Tamil + English, Hindi + English, and Kannada + English.
// Returns which confirmed card and which word-index sourceSpan to play from the doctor's own voice recording.
// Unsafe/out-of-plan questions → clinic referral; red flags → 108.

import { drugByName, purposeOf, unitOf } from './drugs';
import {
  cleanToken,
  matchDrug,
  STRONG_MATCH_SCORE,
  stripCaseSuffix,
  type ParsedFollowUpCard,
  type ParsedMedicineCard,
  type SourceSpan,
} from './parser';
import type { Lang, MedicineCard, PatientAnswer, Plan, Timing } from './types';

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
// Safety & intent detectors (Tamil, Hindi, Kannada, English)
// ============================================================================

type ReplyLang = 'ta' | 'hi' | 'kn';

const TAMIL_RE = /[\u0B80-\u0BFF]/;
const DEVANAGARI_RE = /[\u0900-\u097F]/;
const KANNADA_RE = /[\u0C80-\u0CFF]/;

function detectReplyLang(text: string, hint?: Lang): ReplyLang {
  if (DEVANAGARI_RE.test(text)) return 'hi';
  if (KANNADA_RE.test(text)) return 'kn';
  if (TAMIL_RE.test(text)) return 'ta';
  if (hint === 'hi' || hint === 'kn' || hint === 'ta') return hint;
  return 'ta';
}

const EMERGENCY_PATTERNS: RegExp[] = [
  // Chest pain / tightness
  /chest\s*(?:pain|tight|pressure|heavy|ache)|heart\s*(?:pain|attack)/i,
  /நெஞ்சு\s*(?:வலி|வலிக்கிது|இறுக்குது|அழுத்துது|பிடிக்குது)/,
  /nenju\s*(?:vali|valikkudhu|irukkudhu)/i,
  /ಎದೆ\s*ನೋವು|ede\s*novu/i,
  /सीने\s*में\s*(?:दर्द|जकड़न|भारीपन)|छाती\s*में\s*(?:दर्द|जकड़न)|दिल\s*का\s*दौरा/,
  /seene\s*mein\s*dard|chhati\s*mein\s*dard/i,
  // Breathing difficulty
  /can'?t\s*breathe|cannot\s*breathe|breathing\s*(?:problem|difficulty|hard|trouble)|breathless|short(?:ness)?\s*of\s*breath/i,
  /மூச்சு\s*(?:விட\s*கஷ்டம்|திணறல்|முட்டுது|வரல|இழுக்குது|வாங்குது)/,
  /moochu\s*(?:vida\s*kashtam|thinaral|muttudhu|varala)/i,
  /ಉಸಿರಾಟ\s*(?:ಕಷ್ಟ|ತೊಂದರೆ)|usirata\s*kashta/i,
  /सा[ंँ]स\s*(?:फूल|लेने\s*में\s*(?:दिक्कत|तकलीफ|परेशानी|कठिनाई)|नहीं\s*आ)|दम\s*घुट/,
  /saans\s*(?:phool|lene\s*mein)/i,
  // Unconscious / fainting / seizure / stroke / severe bleeding
  /unconscious|faint(?:ed|ing)?|passed\s*out|collapsed|not\s*waking|seizure|fits|stroke|heavy\s*bleeding/i,
  /மயக்கம்|மயங்கி|சுயநினைவு\s*(?:இல்ல|இல்லை)|வலிப்பு|ரத்தம்\s*அதிகமா/,
  /mayakkam|mayangi|valippu/i,
  /ಪ್ರಜ್ಞೆ\s*ತಪ್ಪಿದೆ|ಮೂರ್ಛೆ|ತಲೆ\s*ತಿರುಗಿ\s*ಬಿದ್ದರು|prajne\s*tappide/i,
  /बेहोश|बेहोशी|मूर्छित|चक्कर\s*आकर\s*गिर|दौरा\s*पड़|बहुत\s*(?:ज्यादा\s*)?खून\s*बह/,
  /behosh|behoshi/i,
  // Severe allergic swelling
  /(?:face|throat|lips|tongue)\s*swelling|முகம்\s*வீக்கம்|தொண்டை\s*வீக்கம்|चेहरे\s*(?:पर\s*)?सूजन|गले\s*में\s*सूजन/i,
];

const REFER_CLINICAL_PATTERNS: RegExp[] = [
  // Stopping / changing / doubling / missing dose
  /\b(?:stop|skip|missed|miss|double|half|change|reduce|increase)\b/i,
  /நிறுத்தலாமா|நிறுத்திடலாமா|விட்டுடலாமா|விட்டா|மறந்துட்டேன்|ரெண்டு\s*போடலாமா|மாத்தலாமா|குறைக்கலாமா|அதிகமா/,
  /niruthalama|vittudalama|marandhutten|maranthuten|maathalama/i,
  /ನಿಲ್ಲಿಸಬಹುದಾ|ಬಿಡಬಹುದಾ|ಮರೆತುಹೋಯಿತು/i,
  /बंद\s*कर|छोड़\s*द|भूल\s*(?:गय|गई|गए)|दो\s*(?:गोली|बार)\s*(?:ले|खा)\s*सकत|कम\s*कर\s*सकत|बदल\s*सकत/,
  // Side effects / symptoms (non-emergency)
  /\b(?:dizzy|dizziness|giddy|vomit|vomiting|nausea|rash|itch|itching|swelling|headache|stomach\s*pain|diarrh?ea|loose\s*motion|side\s*effect|allergy|fever)\b/i,
  /தல(?:ை)?\s*(?:சுத்துது|சுத்தல்|வலி)|வாந்தி|குமட்டல்|அரிப்பு|வீக்கம்|வயி(?:று|ற்று)\s*வலி|பக்க\s*விளைவு|காய்ச்சல்|வலி\s*இருக்கு|சரியில்ல/,
  /thala(?:i)?\s*(?:suththudhu|suthudhu|suthal|vali)|vaanthi|arippu|vayiru\s*vali/i,
  /ತಲೆ\s*ಸುತ್ತು|ವಾಂತಿ|ಹೊಟ್ಟೆ\s*ನೋವು|ತುರಿಕೆ/i,
  /चक्कर|उल्टी|उलटी|जी\s*मिचला|खुजली|दाने|सूजन|सिर\s*दर्द|सर\s*दर्द|पेट\s*(?:में\s*)?दर्द|दस्त|साइड\s*इफेक्ट|एलर्जी|बुखार|तबीयत\s*(?:खराब|ठीक\s*नहीं)/,
  // Interactions / diet / alcohol / other medicines / pregnancy
  /\b(?:alcohol|drink|beer|wine|coffee|tea|milk|curd|banana|other\s*(?:tablet|medicine)|another\s*(?:tablet|medicine)|pregnant|breastfeed)\b/i,
  /பால்|காபி|டீ|வேற\s*மாத்திரை|மத்த\s*மாத்திரை|மது|கர்ப்பம்/,
  /vera\s*maathirai|matha\s*maathirai/i,
  /शराब|दूध|चाय|कॉफी|दूसरी\s*(?:गोली|दवाई|दवा)|गर्भवती/,
];

const FOOD_Q_RE =
  /food|meal|eat|eating|before|after|empty\s*stomach|சாப்பாட்டுக்கு|சாப்பிட்டுட்டு|சாப்பிட்ட|முன்னாடி|முன்னாடியா|அப்புறம்|அப்புறமா|பின்னாடி|பின்னாடியா|வெறும்\s*வயி|saapaat|munnadi|pinnadi|apram|ಊಟದ|ಊಟಕ್ಕೆ|ಮೊದಲು|ಮುಂಚೆ|ನಂತರ|ಖಾಲಿ\s*ಹೊಟ್ಟೆ|खाने|खाना|भोजन|नाश्ते|पहले|बाद|खाली\s*पेट|khane|pehle|baad/i;

const TIMING_Q_RE =
  /when|what\s*time|which\s*(?:tablet|medicine|pill)|morning|afternoon|night|எப்போ|எப்ப|எந்த\s*நேரம்|எந்த\s*மாத்திரை|காலை|காலையில|காலைல|மதியம்|ராத்திரி|இரவு|நைட்|eppo|endha\s*maathirai|kaalai|raathiri|ಯಾವಾಗ|ಯಾವ\s*ಮಾತ್ರೆ|ಬೆಳಿಗ್ಗೆ|ಮಧ್ಯಾಹ್ನ|ರಾತ್ರಿ|कब|किस\s*समय|कौन\s*सी\s*(?:गोली|दवाई|दवा|tablet)|सुबह|दोपहर|शाम|रात|subah|dopahar|raat/i;

const DOSE_Q_RE =
  /how\s*many\s*(?:tablet|pill|dose)?|dose|mg|strength|எத்தனை\s*(?:மாத்திரை|டேப்லெட்)?|எவ்வளவு\s*(?:மாத்திரை|போடணும்)?|ethana|evlo|ಎಷ್ಟು\s*ಮಾತ್ರೆ|कितनी\s*(?:गोली|गोलियां|गोलियाँ|tablet)|कितना\s*(?:लेना|खाना|mg)|kitni\s*goli/i;

const DURATION_Q_RE =
  /how\s*(?:long|many\s*(?:days|weeks|months))|duration|days|weeks|months|எத்தனை\s*(?:நாள்|வாரம்|மாசம்)|எவ்வளவு\s*நாள்|எதுவரைக்கும்|evlo\s*naal|ethana\s*naal|ಎಷ್ಟು\s*(?:ದಿನ|ವಾರ|ತಿಂಗಳು)|कितने\s*(?:दिन|हफ्ते|हफ़्ते|महीने)|कब\s*तक|kitne\s*(?:din|hafte|mahine)/i;

const PURPOSE_Q_RE =
  /what\s*(?:is|for)|why|purpose|எதுக்கு|எதற்காக|என்ன\s*(?:மாத்திரை|மருந்து)|edukku|edharkku|enna\s*maathirai|ಯಾವುದಕ್ಕೆ|ಏಕೆ|किस\s*(?:लिए|काम)|किसके\s*लिए|क्यों/i;

const TEST_Q_RE =
  /\b(?:test|tests|sugar\s*test|lipid\s*(?:test|profile)|hba1c|blood\s*test|ecg|scan|lab|report)\b|டெஸ்ட்|பரிசோதனை|ಟೆಸ್ಟ್|टेस्ट|जांच|जाँच|रिपोर्ट/i;

const FOLLOWUP_Q_RE =
  /\b(?:review|follow[- ]?up|next\s*visit|come\s*back|visit\s*again)\b|திரும்ப\s*(?:வரணும்|வாங்க)|எப்போ\s*வரணும்|அடுத்த\s*(?:முறை|விசிட்)|eppo\s*varanum|thirumba|ಯಾವಾಗ\s*ಬರಬೇಕು|ಮತ್ತೆ\s*ಬರಬೇಕು|कब\s*(?:आना|दिखाना)|दोबारा\s*(?:आना|दिखाना)|अगली\s*बार|फॉलो\s*अप/i;

const ALL_LIST_Q_RE =
  /all\s*(?:tablet|medicine)|list|எல்லா\s*மாத்திரை|என்னென்ன\s*மாத்திரை|enna\s*ellaam|सभी\s*(?:गोली|दवाई|दवा)|सारी\s*(?:गोली|दवाई|दवा)/i;

// ============================================================================
// Helpers
// ============================================================================

export function isEmergencyText(text: string): boolean {
  return EMERGENCY_PATTERNS.some((re) => re.test(text));
}

function timingSlotInQuestion(q: string): Timing | null {
  const tokens = q.split(/\s+/).map((w) => stripCaseSuffix(cleanToken(w)));
  for (const t of tokens) {
    if (/^(morning|காலை|காலையில|காலைல|காலையில்|kaalai|kaalaiyila|ಬೆಳಿಗ್ಗೆ|ಬೆಳಗ್ಗೆ|सुबह|सवेरे|subah)$/.test(t)) return 'morning';
    if (/^(afternoon|மதியம்|மதியானம்|madhiyam|ಮಧ್ಯಾಹ್ನ|दोपहर|dopahar)$/.test(t)) return 'afternoon';
    if (/^(night|evening|ராத்திரி|இரவு|நைட்|நைட்டு|raathiri|iravu|ರಾತ್ರಿ|ಸಂಜೆ|रात|शाम|raat|shaam)$/.test(t)) return 'night';
  }
  return null;
}

function formatTiming(timing: Timing[], lang: ReplyLang): string {
  if (timing.length === 0) return '';
  if (lang === 'kn') {
    const map: Record<Timing, string> = { morning: 'ಬೆಳಿಗ್ಗೆ', afternoon: 'ಮಧ್ಯಾಹ್ನ', night: 'ರಾತ್ರಿ' };
    return timing.map((t) => map[t]).join(', ');
  }
  if (lang === 'hi') {
    const map: Record<Timing, string> = { morning: 'सुबह', afternoon: 'दोपहर', night: 'रात' };
    return timing.map((t) => map[t]).join(', ');
  }
  const map: Record<Timing, string> = { morning: 'காலை', afternoon: 'மதியம்', night: 'night' };
  return timing.map((t) => map[t]).join(', ');
}

function formatFood(food: MedicineCard['food'], lang: ReplyLang): string {
  if (lang === 'kn') {
    if (food === 'before') return 'ಊಟದ ಮೊದಲು';
    if (food === 'after') return 'ಊಟದ ನಂತರ';
    return 'ಊಟದ ಮೊದಲು ಅಥವಾ ನಂತರ';
  }
  if (lang === 'hi') {
    if (food === 'before') return 'खाने से पहले';
    if (food === 'after') return 'खाने के बाद';
    return 'खाने से पहले या बाद में';
  }
  if (food === 'before') return 'சாப்பாட்டுக்கு முன்னாடி';
  if (food === 'after') return 'சாப்பாட்டுக்கு அப்புறம்';
  return 'சாப்பாட்டுக்கு முன்னாடியோ அப்புறமோ';
}

function formatDays(days: number, lang: ReplyLang): string {
  if (lang === 'kn') {
    if (days === 30) return '1 ತಿಂಗಳು (30 ದಿನ)';
    if (days % 7 === 0 && days >= 7) return `${days / 7} ವಾರ (${days} ದಿನ)`;
    return `${days} ದಿನ`;
  }
  if (lang === 'hi') {
    if (days === 30) return '1 महीना (30 दिन)';
    if (days % 7 === 0 && days >= 7) return `${days / 7} हफ्ते (${days} दिन)`;
    return `${days} दिन`;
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

  // 1. Direct match against confirmed medicines (name, catalog aliases)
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

  // 2. Match by common purpose words ("BP tablet" / "sugar tablet" / "சுகர் மாத்திரை" / "शुगर की गोली")
  if (/\bbp\b|ரத்த\s*அழுத்தம்|बीपी|ब्लड\s*प्रेशर|ಬಿಪಿ/i.test(q)) {
    const bpMed = confirmedMeds.find((m) => drugByName(m.name)?.purposeEn.toLowerCase().includes('bp'));
    if (bpMed) return { confirmed: bpMed };
  }
  if (/\bsugar\b|சுகர்|சர்க்கரை|शुगर|ಶುಗರ್/i.test(q) && !TEST_Q_RE.test(q)) {
    const sugarMed = confirmedMeds.find((m) => drugByName(m.name)?.purposeEn.toLowerCase().includes('sugar'));
    if (sugarMed) return { confirmed: sugarMed };
  }
  if (/\bcholesterol\b|கொலஸ்ட்ரால்|कोलेस्ट्रॉल|ಕೊಲೆಸ್ಟ್ರಾಲ್/i.test(q) && !TEST_Q_RE.test(q)) {
    const cholMed = confirmedMeds.find((m) => drugByName(m.name)?.purposeEn.toLowerCase().includes('cholesterol'));
    if (cholMed) return { confirmed: cholMed };
  }

  // 3. Check tokens against the 10-drug catalog to catch questions about medicines NOT in confirmed plan
  const tokens = q.split(/\s+/).map((w) => stripCaseSuffix(cleanToken(w))).filter((w) => w.length >= 4);
  for (const tok of tokens) {
    const res = matchDrug(tok);
    if (res.best && res.best.score >= STRONG_MATCH_SCORE) {
      const inPlan = confirmedMeds.find((m) => m.name.toLowerCase() === res.best!.drug.name.toLowerCase());
      if (inPlan) return { confirmed: inPlan };
      return { unknownDrugName: res.best.drug.name };
    }
  }

  return {};
}

function buildSuggestions(
  confirmedMeds: ParsedMedicineCard[],
  confirmedFollowUp: ParsedFollowUpCard | null,
  lang: ReplyLang,
): string[] {
  const out: string[] = [];
  const night = confirmedMeds.find((m) => m.timing.includes('night'));
  const morning = confirmedMeds.find((m) => m.timing.includes('morning'));
  if (lang === 'kn') {
    if (night) out.push('ರಾತ್ರಿ ಮಾತ್ರೆ ಊಟದ ಮೊದಲೋ ನಂತರವೋ?');
    if (morning) out.push('ಬೆಳಿಗ್ಗೆ ಯಾವ ಮಾತ್ರೆ ತಗೊಳ್ಳಬೇಕು?');
    if (confirmedFollowUp?.tests.length) out.push('ಯಾವ test ಮಾಡಿಸಬೇಕು?');
    else out.push('ಎಷ್ಟು ದಿನ ಮಾತ್ರೆ ತಗೊಳ್ಳಬೇಕು?');
    return out.slice(0, 3);
  }
  if (lang === 'hi') {
    if (night) out.push('Night वाली tablet खाने से पहले लेनी है या बाद में?');
    if (morning) out.push('सुबह कौन सी गोली लेनी है?');
    if (confirmedFollowUp?.tests.length) out.push('कौन सा test करवाना है?');
    else out.push('कितने दिन दवाई लेनी है?');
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
export function answerQuestion(q: string, plan: Plan, langHint?: Lang): RichPatientAnswer {
  const text = q.trim();
  const lang = detectReplyLang(text, langHint);

  if (!text) {
    return {
      kind: 'unclear',
      reply:
        lang === 'kn'
          ? 'ಸರಿಯಾಗಿ ಕೇಳಿಸಲಿಲ್ಲ ಅಮ್ಮ, ಇನ್ನೊಮ್ಮೆ ಕೇಳಿ.'
          : lang === 'hi'
            ? 'ठीक से सुनाई नहीं दिया, कृपया फिर से पूछें।'
            : 'சரியா கேக்கல அம்மா, இன்னொரு தடவை கேளுங்க.',
    };
  }

  // 1. Emergency red flags ALWAYS win (even if plan is empty/unconfirmed)
  if (isEmergencyText(text)) {
    return {
      kind: 'emergency',
      reply:
        lang === 'kn'
          ? 'ಇದು ತುರ್ತು ಪರಿಸ್ಥಿತಿ! ತಕ್ಷಣ hospital-ಗೆ ಹೋಗಿ · 108-ಗೆ call ಮಾಡಿ.'
          : lang === 'hi'
            ? 'यह इमरजेंसी है! तुरंत अस्पताल जाएं · 108 पर call करें।'
            : 'இது அவசர நிலை! உடனே hospital-க்கு போங்க · 108-க்கு call பண்ணுங்க.',
      emergencyNumber: '108',
      callClinic: true,
    };
  }

  // 2. Clinical judgment / unsafe topics → always refer to clinic
  if (REFER_CLINICAL_PATTERNS.some((re) => re.test(text))) {
    return {
      kind: 'refer',
      reply:
        lang === 'kn'
          ? 'ಇದರ ಬಗ್ಗೆ doctor ಬಳಿ ಕೇಳುವುದು ಒಳ್ಳೆಯದು. Clinic-ಗೆ call ಮಾಡಿ.'
          : lang === 'hi'
            ? 'इसके बारे में डॉक्टर से पूछना बेहतर होगा। कृपया Clinic पर call करें।'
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
      reply:
        lang === 'kn'
          ? 'ಇನ್ನೂ doctor plan confirm ಆಗಿಲ್ಲ. Clinic-ಗೆ call ಮಾಡಿ.'
          : lang === 'hi'
            ? 'अभी doctor का plan confirm नहीं हुआ है। कृपया Clinic पर call करें।'
            : 'இன்னும் doctor plan confirm ஆகல. Clinic-க்கு call பண்ணுங்க.',
      callClinic: true,
    };
  }

  // 4. Did the patient ask about a specific medicine?
  const mentioned = detectMentionedDrug(text, confirmedMeds);
  if (mentioned.unknownDrugName) {
    return {
      kind: 'refer',
      reply:
        lang === 'kn'
          ? `${mentioned.unknownDrugName} ಈ plan-ನಲ್ಲಿ ಇಲ್ಲ. Clinic-ಗೆ call ಮಾಡಿ.`
          : lang === 'hi'
            ? `${mentioned.unknownDrugName} इस confirmed plan में नहीं है। कृपया Clinic पर call करें।`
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
        reply:
          lang === 'kn'
            ? 'Test / review ವಿವರ confirm ಆಗಿಲ್ಲ. Clinic-ಗೆ call ಮಾಡಿ.'
            : lang === 'hi'
              ? 'Test और review की जानकारी अभी confirm नहीं हुई है। Clinic पर call करें।'
              : 'Test மற்றும் review விவரம் இன்னும் confirm ஆகல. Clinic-க்கு call பண்ணுங்க.',
        callClinic: true,
      };
    }

    if (askingTest && confirmedFollowUp.tests.length > 0) {
      const testList = confirmedFollowUp.tests.join(', ');
      const when =
        confirmedFollowUp.followUpInDays != null
          ? ` (${formatDays(confirmedFollowUp.followUpInDays, lang)})`
          : '';
      return {
        kind: 'answer',
        reply:
          lang === 'kn'
            ? `Doctor ಹೇಳಿರುವ test: ${testList}${when}.`
            : lang === 'hi'
              ? `Doctor ने कहा है: ${testList}${when}।`
              : `Doctor சொன்ன test: ${testList}${when}.`,
        cardId: 'followup',
        field: 'tests',
        sourceSpan: confirmedFollowUp.fieldSpans?.tests ?? confirmedFollowUp.sourceSpan,
        cardSourceSpan: confirmedFollowUp.sourceSpan,
        sourceText: confirmedFollowUp.sourceText,
      };
    }

    if (askingFollowUp && confirmedFollowUp.followUpInDays != null) {
      const when = formatDays(confirmedFollowUp.followUpInDays, lang);
      return {
        kind: 'answer',
        reply:
          lang === 'kn'
            ? `${when} ನಂತರ review-ಗೆ ಬನ್ನಿ.`
            : lang === 'hi'
              ? `${when} बाद review के लिए आइए।`
              : `${when} கழிச்சு review-க்கு வாங்க அம்மா.`,
        cardId: 'followup',
        field: 'followUpInDays',
        sourceSpan: confirmedFollowUp.fieldSpans?.followUpInDays ?? confirmedFollowUp.sourceSpan,
        cardSourceSpan: confirmedFollowUp.sourceSpan,
        sourceText: confirmedFollowUp.sourceText,
      };
    }

    return {
      kind: 'refer',
      reply:
        lang === 'kn'
          ? 'ಈ ವಿவர plan-ನಲ್ಲಿ ಇಲ್ಲ. Clinic-ಗೆ call ಮಾಡಿ.'
          : lang === 'hi'
            ? 'यह जानकारी plan में नहीं है। कृपया Clinic पर call करें।'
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

  // 7. Food relation question
  if (askingFood && target) {
    const slotLabel = target.timing.length > 0 ? ` (${formatTiming(target.timing, lang)})` : '';
    const foodLabel = formatFood(target.food, lang);
    return {
      kind: 'answer',
      reply:
        lang === 'kn'
          ? `${target.name}${slotLabel} — ${foodLabel} ತಗೊಳ್ಳಿ.`
          : lang === 'hi'
            ? `${target.name}${slotLabel} — ${foodLabel} लेनी है।`
            : `${target.name}${slotLabel} — ${foodLabel} சாப்பிடணும்.`,
      cardId: target.id,
      field: 'food',
      sourceSpan: target.fieldSpans?.food ?? target.sourceSpan,
      cardSourceSpan: target.sourceSpan,
      sourceText: target.sourceText,
    };
  }

  // 8. Duration question
  if (askingDuration) {
    const withDur = target ?? confirmedMeds.find((m) => m.durationDays != null);
    if (withDur && withDur.durationDays != null) {
      const durText = formatDays(withDur.durationDays, lang);
      return {
        kind: 'answer',
        reply:
          lang === 'kn'
            ? `${withDur.name} — ${durText} ತಗೊಳ್ಳಬೇಕು.`
            : lang === 'hi'
              ? `${withDur.name} — ${durText} तक लेनी है।`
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
      reply:
        lang === 'kn'
          ? 'ಎಷ್ಟು ದಿನ ತಗೊಳ್ಳಬೇಕು ಅಂತ ಇಲ್ಲಿ ಇಲ್ಲ. Clinic-ಗೆ call ಮಾಡಿ.'
          : lang === 'hi'
            ? 'कितने दिन लेनी है यह यहाँ नहीं है। कृपया Clinic पर call करें।'
            : 'எத்தனை நாள் சாப்பிடணும்னு இங்க இல்ல அம்மா. Clinic-க்கு call பண்ணுங்க.',
      callClinic: true,
    };
  }

  // 9. Dose / strength question
  if (askingDose && target) {
    const strPart = target.strengthMg != null ? ` ${target.strengthMg} ${unitOf(target.name)}` : '';
    return {
      kind: 'answer',
      reply:
        lang === 'kn'
          ? `${target.name}${strPart} — ಒಂದು ಸಲಕ್ಕೆ ${target.dose} ಮಾತ್ರೆ.`
          : lang === 'hi'
            ? `${target.name}${strPart} — एक बार में ${target.dose} गोली लेनी है।`
            : `${target.name}${strPart} — ஒரு வேளைக்கு ${target.dose} மாத்திரை சாப்பிடணும்.`,
      cardId: target.id,
      field: 'dose',
      sourceSpan: target.fieldSpans?.dose ?? target.fieldSpans?.strengthMg ?? target.sourceSpan,
      cardSourceSpan: target.sourceSpan,
      sourceText: target.sourceText,
    };
  }

  // 10. Purpose question
  if (askingPurpose && target) {
    const purpose = purposeOf(target.name, lang);
    if (purpose) {
      return {
        kind: 'answer',
        reply: `${target.name} — ${purpose}.`,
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
            const food = m.food !== 'any' ? ` (${formatFood(m.food, lang)})` : '';
            if (lang === 'kn') return `${m.name} (${m.dose})${food}`;
            if (lang === 'hi') return `${m.name} ${m.dose} गोली${food}`;
            return `${m.name} ${m.dose} மாத்திரை${food}`;
          })
          .join(', ');
        return {
          kind: 'answer',
          reply: `${formatTiming([slot], lang)}: ${summary}.`,
          cardId: first.id,
          field: 'timing',
          sourceSpan: first.fieldSpans?.timing ?? first.sourceSpan,
          cardSourceSpan: first.sourceSpan,
          sourceText: first.sourceText,
        };
      }
      return {
        kind: 'answer',
        reply:
          lang === 'kn'
            ? `${formatTiming([slot], 'kn')} ಯಾವುದೇ ಮಾತ್ರೆ ಇಲ್ಲ.`
            : lang === 'hi'
              ? `${formatTiming([slot], 'hi')} कोई गोली नहीं है।`
              : `${formatTiming([slot], 'ta')} எந்த மாத்திரையும் இல்ல அம்மா.`,
        cardId: confirmedMeds[0]?.id,
        field: 'timing',
        sourceSpan: confirmedMeds[0]?.sourceSpan,
        cardSourceSpan: confirmedMeds[0]?.sourceSpan,
      };
    }

    if (target && target.timing.length > 0) {
      const when = formatTiming(target.timing, lang);
      const food = target.food !== 'any' ? ` · ${formatFood(target.food, lang)}` : '';
      const unitWord = lang === 'kn' ? 'ಮಾತ್ರೆ' : lang === 'hi' ? 'गोली' : 'மாத்திரை';
      return {
        kind: 'answer',
        reply: `${target.name} — ${when}${food} (${target.dose} ${unitWord}).`,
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
      const when = m.timing.length > 0 ? formatTiming(m.timing, lang) : '';
      const food = m.food !== 'any' ? formatFood(m.food, lang) : '';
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

  // 13. Unclear → return helpful Tamil / Hindi / Kannada suggestions
  return {
    kind: 'unclear',
    reply:
      lang === 'kn'
        ? 'ಸರಿಯಾಗಿ ಅರ್ಥವಾಗಲಿಲ್ಲ ಅಮ್ಮ, ಇನ್ನೊಮ್ಮೆ ಕೇಳಿ.'
        : lang === 'hi'
          ? 'ठीक से समझ नहीं आया, कृपया फिर से पूछें।'
          : 'சரியா புரியல அம்மா, இன்னொரு தடவை கேளுங்க.',
    suggestions: buildSuggestions(confirmedMeds, confirmedFollowUp, lang),
  };
}
