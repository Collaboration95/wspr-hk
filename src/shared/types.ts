// Shared contract between client, server and logic modules.
// Change it only in coordination: every panel depends on these shapes.

export type Lang = 'ta' | 'hi' | 'en' | 'kn';
/** Inclusive [startWord, endWord] indexes into the STT words array. */
export type WordSpan = [number, number];
/** The demo page's language picker. 'auto' lets STT detect; the demo patient defaults to Tamil. */
export type DemoLang = 'auto' | 'ta' | 'hi' | 'kn';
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
  /** Inclusive word indexes [first, last] into the visit transcript's words, for cutting the doctor's clip. */
  sourceSpan?: [number, number];
  /** Per-field spans, for ▶ clips of a single field. */
  fieldSpans?: { name?: WordSpan; strengthMg?: WordSpan; dose?: WordSpan; timing?: WordSpan; food?: WordSpan; durationDays?: WordSpan };
}

export interface FollowUpCard {
  id: 'followup';
  tests: string[]; // e.g. ["sugar test"]
  followUpInDays: number | null;
  sourceText: string;
  status: CardStatus;
  issues: string[];
  sourceSpan?: [number, number];
  fieldSpans?: { tests?: WordSpan; followUpInDays?: WordSpan };
}

export interface Plan {
  medicines: MedicineCard[];
  followUp: FollowUpCard;
  /** The tokens the spans index (normally the STT words' text). */
  tokens?: string[];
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
  cardId?: string; // 'm1' … or 'followup'
  field?: string;
  sourceSpan?: WordSpan; // the doctor's words that answer it (play this clip)
  cardSourceSpan?: WordSpan;
  sourceText?: string;
  callClinic?: boolean;
  emergencyNumber?: '108';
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
  tookDose?: boolean;
  hasProblem?: boolean;
  severity?: 'none' | 'flag' | 'emergency';
  emergency?: boolean;
  symptom?: string; // short English label for the doctor's flag card
}

/** One transcribed word with times in seconds from the start of its recording. */
export interface Word {
  text: string;
  start: number;
  end: number;
}

/** A playable stretch of a recording. No src → the UI animates a silent stand-in for `duration`. */
export interface Clip {
  src?: string;
  start?: number; // seconds into src
  end?: number;
  duration: number; // seconds
}

/** What one recording (real mic or a demo clip through the virtual mic) produced. */
export interface Utterance {
  text: string;
  words: Word[];
  audioUrl?: string;
  /** Where speech starts in audioUrl (seconds), when the recording has a long lead-in. */
  audioStart?: number;
  durationSec: number;
  provider?: string; // 'elevenlabs'
}

export type ChatKind = 'voice' | 'text' | 'plan' | 'reminder' | 'alert' | 'answer' | 'logged' | 'thanks';

export interface ChatMessage {
  id: string;
  at: number; // simulated minutes
  from: 'doctor' | 'sollu' | 'patient';
  kind: ChatKind;
  text?: string;
  audioUrl?: string; // object URL for recorded audio
  doseId?: string;
  durationSec?: number;
  audioStart?: number;
  /** 'answer': which card answered it, and how. */
  medicineId?: string;
  span?: WordSpan; // the doctor's words that answer it
  tone?: 'answer' | 'refer' | 'emergency';
  /** 'logged': the dose result. */
  taken?: boolean;
  problem?: string; // the patient's words about a problem, in her script
  mascot?: 'idle' | 'happy';
}

/** A follow-up problem raised to the doctor (D4). */
export interface Flag {
  id: string;
  at: number; // simulated minutes
  patientId: string;
  patientName: string;
  words: string; // the patient's own words, in her script
  gloss: string; // short English gloss for the doctor, e.g. "dizzy"
  audioUrl?: string;
  durationSec?: number;
  audioStart?: number;
  doseId?: string;
  seen: boolean;
}

/** GET /api/config. Both keys are required; `ready` is false (and recording disabled) until both are set. */
export interface ProviderConfig {
  stt: 'elevenlabs' | null;
  llm: 'openai' | null;
  ready: boolean;
  /** Env var names that are not set, e.g. ['ELEVENLABS_API_KEY', 'OPENAI_API_KEY']. */
  missing: string[];
}
