// Shared contract between client, server and logic modules.
// Change it only in coordination: every panel depends on these shapes.

export type Lang = 'ta' | 'hi' | 'en';
export type Timing = 'morning' | 'afternoon' | 'night';
export type Food = 'before' | 'after' | 'any';
export type CardStatus = 'unconfirmed' | 'amber' | 'red' | 'confirmed';

/** One row of the bundled medicine list. */
export interface DrugEntry {
  name: string; // canonical generic name, e.g. "Metformin"
  aliases: string[]; // brand names and common mishearings, e.g. ["Glycomet", "metfor min"]
  strengthsMg: number[]; // usual tablet strengths
  maxDailyMg: number; // above this → red card
  purposeEn: string; // "sugar tablet"
  purposeTa: string; // "சுகர் மாத்திரை" / Tanglish gloss for the patient
}

export interface MedicineCard {
  id: string;
  name: string; // best-match canonical name (or raw heard text if no match)
  strengthMg: number | null;
  dose: number; // tablets per time
  timing: Timing[];
  food: Food;
  durationDays: number | null;
  sourceText: string; // the exact words this card came from, in the doctor's mix
  matchScore: number; // 0..1 against the medicine list
  candidates: string[]; // top alternatives when amber
  status: CardStatus;
  issues: string[]; // human-readable reasons for amber/red, e.g. "Metformin 5000 mg is above the usual range"
}

export interface FollowUpCard {
  id: 'followup';
  tests: string[]; // e.g. ["sugar test"]
  followUpInDays: number | null;
  sourceText: string;
  status: CardStatus;
  issues: string[];
}

export interface Plan {
  medicines: MedicineCard[];
  followUp: FollowUpCard;
}

export interface Patient {
  id: string;
  name: string;
  age: number;
  lang: Lang;
  phone: string;
}

/** Result of the doctor's spoken reply to a read-back. */
export type ConfirmAction =
  | { action: 'confirm' }
  | { action: 'update'; patch: Partial<MedicineCard> | Partial<FollowUpCard>; say: string }
  | { action: 'pick'; index: number }
  | { action: 'unclear'; say: string };

/** Result of a patient's free question. */
export interface PatientAnswer {
  kind: 'answer' | 'refer' | 'emergency' | 'unclear';
  reply: string; // spoken text, built from templates + confirmed fields only
  suggestions?: string[]; // tap-to-hear questions when unclear
}

export type DoseStatus = 'upcoming' | 'asked' | 'taken' | 'not_yet' | 'skipped' | 'problem';

export interface DoseEvent {
  id: string;
  medicineId: string;
  medicineName: string;
  day: number; // 0 = visit day
  timing: Timing;
  at: number; // simulated minutes since day-0 00:00
  status: DoseStatus;
  patientWords?: string;
  agentReply?: string;
}

export interface FollowUpResult {
  intent: Exclude<DoseStatus, 'upcoming' | 'asked'> | 'unclear';
  reply: string; // what the agent says back
  escalate: boolean; // true → doctor dashboard alert
}

export type ChatKind = 'voice' | 'text' | 'plan' | 'reminder' | 'alert';

export interface ChatMessage {
  id: string;
  at: number; // simulated minutes
  from: 'doctor' | 'sollu' | 'patient';
  kind: ChatKind;
  text?: string;
  audioUrl?: string; // object URL for recorded audio
  doseId?: string;
}

/** GET /api/config */
export interface ProviderConfig {
  stt: 'wispr' | 'sarvam' | 'elevenlabs' | 'openai' | null; // null → browser speech
  tts: 'sarvam' | 'elevenlabs' | 'openai' | null; // null → browser speechSynthesis
  llm: 'anthropic' | 'openai' | null; // null → rule-based
}
