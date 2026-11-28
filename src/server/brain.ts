// Express Router for Sollu's brain endpoints (mounted at /api):
//   POST /parse    { transcript, text?, words?, lang? } → ParsedPlan & { provider: 'openai' }
//   POST /classify { words, dose?, lang? }              → RichFollowUpResult & { provider: 'openai' | 'safety' }
//   POST /answer   { question, q?, plan, lang? }        → RichPatientAnswer & { provider: 'openai' | 'safety' }
//
// The brain is OpenAI Structured Outputs (gpt-5-mini by default). It is required:
//   - No OPENAI_API_KEY → 503 { error: 'key not set', missing: ['OPENAI_API_KEY'] }.
//   - An OpenAI error or timeout → 502 { error: "couldn't read that" }. The client shows
//     "Couldn't read that · try again" with a retry. There is no rule-based stand-in.
// What the shared rule code still does, on top of OpenAI (validation and safety, not a fallback):
//   - parse: fills fields the model left empty, drops tests that were never said, then
//     normalizePlan (10-drug normalisation + safety checks) and dedupePlan.
//   - classify / answer: red-flag (108) detection is deterministic and runs first, so an
//     emergency is never delayed by, or left to, the model. classify also ORs the rule
//     classifier's taken/problem cues into the model's answer so a symptom is never dropped.
// Plain fetch only; zero extra dependencies; never logs keys.

import express, { Router, type Request, type Response } from 'express';
import { answerQuestion, isEmergencyText, type AnswerField, type RichPatientAnswer } from '../shared/answers';
import { CANONICAL_DRUG_NAMES } from '../shared/drugs';
import { classifyFollowUp, type RichFollowUpResult } from '../shared/followup';
import {
  dedupePlan,
  findSpanForSubstring,
  isStopWord,
  normalizePlan,
  parsePlan,
  tokenizeWords,
  type MedicineFieldSpans,
  type ParsedFollowUpCard,
  type ParsedMedicineCard,
  type ParsedPlan,
  type SourceSpan,
  type WordInput,
} from '../shared/parser';
import type { DoseEvent, Food, Lang, Plan, Timing } from '../shared/types';
import { env } from './env';

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';
const DEFAULT_MODEL = 'gpt-5-mini';
const DEFAULT_TIMEOUT_MS = 25_000;

export interface BrainOptions {
  /** Override fetch for unit tests (defaults to global fetch). */
  fetchImpl?: typeof fetch;
  /** Override environment lookup for unit tests (defaults to process.env via env()). */
  getEnv?: (key: string) => string | undefined;
  /** Request timeout in ms (default 25000). */
  timeoutMs?: number;
}

function resolveEnv(opts?: BrainOptions) {
  return opts?.getEnv ?? env;
}

function parseLangParam(v: unknown): Lang | undefined {
  if (v === 'ta' || v === 'hi' || v === 'kn' || v === 'en') return v;
  return undefined;
}

/** No OPENAI_API_KEY: the router answers 503 "key not set". */
export class BrainKeyMissingError extends Error {
  readonly status = 503;
  constructor() {
    super('key not set');
    this.name = 'BrainKeyMissingError';
  }
}

/** OpenAI failed (network, HTTP error, timeout, refusal, or a reply that doesn't fit the schema). */
export class BrainUpstreamError extends Error {
  readonly status = 502;
  constructor(message: string) {
    super(message);
    this.name = 'BrainUpstreamError';
  }
}

/** True when OPENAI_API_KEY is set. Without it every brain endpoint is "key not set". */
export function brainKeySet(opts?: BrainOptions): boolean {
  return Boolean(resolveEnv(opts)('OPENAI_API_KEY'));
}

function requireKey(opts?: BrainOptions): void {
  if (!brainKeySet(opts)) throw new BrainKeyMissingError();
}

// ============================================================================
// OpenAI Structured Outputs JSON Schemas (strict: true)
// ============================================================================

const SPAN_SCHEMA = {
  anyOf: [
    {
      type: 'array',
      items: { type: 'integer' },
    },
    { type: 'null' },
  ],
};

export const MEDICINE_NAME_ENUM = [...CANONICAL_DRUG_NAMES, 'unknown'] as const;

export const PARSE_JSON_SCHEMA = {
  name: 'sollu_plan',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['medicines', 'followUp'],
    properties: {
      medicines: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'name',
            'heardName',
            'strengthMg',
            'dose',
            'timing',
            'food',
            'durationDays',
            'sourceText',
            'sourceSpan',
            'fieldSpans',
          ],
          properties: {
            name: { type: 'string', enum: [...MEDICINE_NAME_ENUM] },
            heardName: { type: ['string', 'null'] },
            strengthMg: { type: ['number', 'null'] },
            dose: { type: 'number' },
            timing: {
              type: 'array',
              items: { type: 'string', enum: ['morning', 'afternoon', 'night'] },
            },
            food: { type: 'string', enum: ['before', 'after', 'any'] },
            durationDays: { type: ['integer', 'null'] },
            sourceText: { type: 'string' },
            sourceSpan: SPAN_SCHEMA,
            fieldSpans: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'strengthMg', 'dose', 'timing', 'food', 'durationDays'],
              properties: {
                name: SPAN_SCHEMA,
                strengthMg: SPAN_SCHEMA,
                dose: SPAN_SCHEMA,
                timing: SPAN_SCHEMA,
                food: SPAN_SCHEMA,
                durationDays: SPAN_SCHEMA,
              },
            },
          },
        },
      },
      followUp: {
        type: 'object',
        additionalProperties: false,
        required: ['tests', 'followUpInDays', 'sourceText', 'sourceSpan', 'fieldSpans'],
        properties: {
          tests: { type: 'array', items: { type: 'string' } },
          followUpInDays: { type: ['integer', 'null'] },
          sourceText: { type: 'string' },
          sourceSpan: SPAN_SCHEMA,
          fieldSpans: {
            type: 'object',
            additionalProperties: false,
            required: ['tests', 'followUpInDays'],
            properties: {
              tests: SPAN_SCHEMA,
              followUpInDays: SPAN_SCHEMA,
            },
          },
        },
      },
    },
  },
} as const;

export const CLASSIFY_JSON_SCHEMA = {
  name: 'sollu_followup_classification',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['intent', 'tookDose', 'hasProblem', 'escalate', 'severity', 'symptom', 'reply'],
    properties: {
      intent: { type: 'string', enum: ['taken', 'not_yet', 'skipped', 'problem', 'unclear'] },
      tookDose: { type: 'boolean' },
      hasProblem: { type: 'boolean' },
      escalate: { type: 'boolean' },
      severity: { type: 'string', enum: ['none', 'flag', 'emergency'] },
      symptom: { type: ['string', 'null'] },
      reply: { type: 'string' },
    },
  },
} as const;

export const ANSWER_JSON_SCHEMA = {
  name: 'sollu_patient_answer',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['kind', 'cardId', 'field', 'reply'],
    properties: {
      kind: { type: 'string', enum: ['answer', 'refer', 'emergency', 'unclear'] },
      cardId: { type: ['string', 'null'] },
      field: {
        anyOf: [
          {
            type: 'string',
            enum: ['name', 'strengthMg', 'dose', 'timing', 'food', 'durationDays', 'tests', 'followUpInDays', 'all'],
          },
          { type: 'null' },
        ],
      },
      reply: { type: 'string' },
    },
  },
} as const;

// ============================================================================
// Low-level OpenAI Structured Outputs call (plain fetch, 10s timeout, no key logging)
// ============================================================================

async function callOpenAiStructured<T>(
  system: string,
  user: string,
  jsonSchema: { readonly name: string; readonly strict: true; readonly schema: unknown },
  maxTokens: number,
  opts?: BrainOptions,
): Promise<T> {
  const get = resolveEnv(opts);
  const key = get('OPENAI_API_KEY');
  if (!key) throw new BrainKeyMissingError();

  const model = get('OPENAI_MODEL') ?? DEFAULT_MODEL;
  const fetchFn = opts?.fetchImpl ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const baseBody = {
    model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: jsonSchema,
    },
    max_completion_tokens: maxTokens,
  };

  const post = async (body: object) => {
    const res = await fetchFn(OPENAI_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const err: Error & { status?: number } = new Error(`openai HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res;
  };

  try {
    let res: globalThis.Response;
    try {
      res = await post({ ...baseBody, reasoning_effort: 'minimal' });
    } catch (e) {
      // A model that doesn't take reasoning_effort answers 400: send the same request without it.
      if ((e as { status?: number })?.status === 400) {
        res = await post(baseBody);
      } else {
        throw e;
      }
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null; refusal?: string | null } }>;
    };
    const msg = data.choices?.[0]?.message;
    if (msg?.refusal) throw new Error('openai refused');
    if (!msg?.content) throw new Error('openai empty content');
    return JSON.parse(msg.content) as T;
  } catch (e) {
    if (e instanceof BrainUpstreamError) throw e;
    const name = (e as { name?: string })?.name;
    throw new BrainUpstreamError(name === 'TimeoutError' ? 'openai timeout' : (e as Error)?.message ?? String(e));
  }
}

// ============================================================================
// Coercion helpers
// ============================================================================

const TIMINGS: Timing[] = ['morning', 'afternoon', 'night'];

function coerceSpan(v: unknown, maxIdx: number): SourceSpan | undefined {
  if (!Array.isArray(v) || v.length !== 2) return undefined;
  const a = Number(v[0]);
  const b = Number(v[1]);
  if (!Number.isInteger(a) || !Number.isInteger(b) || maxIdx < 0) return undefined;
  const start = Math.max(0, Math.min(maxIdx, a));
  const end = Math.max(start, Math.min(maxIdx, b));
  return [start, end];
}

function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

// ============================================================================
// 1. Parse (OpenAI, then rule-based validation)
// ============================================================================

const PARSE_SYSTEM = `You extract a structured outpatient prescription from an Indian doctor speaking naturally in Tamil + English, Hindi + English, or Kannada + English.

CRITICAL RULES:
- ONLY extract medicines the doctor explicitly prescribes. Ignore ordinary conversational words, greetings, fillers, questions, and lifestyle advice (e.g. நீங்க, பாருங்க, பார்த்தேன், சரி, அம்மா, ठीक है, शर्मा जी, ಸರಿ, ಸರ್, drink water, sleep well). If no medicine is prescribed, return medicines: [].
- Allowed canonical medicine names (use these exact spellings):
  Paracetamol (brands: Dolo, Crocin, Calpol; Indic: பாராசிட்டமால், पैरासिटामोल, ಪ್ಯಾರಸಿಟಮಾಲ್)
  Amlodipine (brands: Amlong, Stamlo; Indic: அம்லோடிபின், एम्लोडिपिन, ಅಮ್ಲೋಡಿಪಿನ್)
  Metformin (brands: Glycomet; Indic: மெட்ஃபார்மின், मेटफॉर्मिन, ಮೆಟ್ಫಾರ್ಮಿನ್)
  Telmisartan (brands: Telma; Indic: டெல்மிசார்டன், टेल्मीसार्टन, ಟೆಲ್ಮಿಸಾರ್ಟನ್)
  Atorvastatin (brands: Lipitor, Atorva; Indic: அடோர்வாஸ்டாடின், एटोरवास्टेटिन, ಅಟೋರ್ವಾಸ್ಟಾಟಿನ್)
  Pantoprazole (brands: Pan, Pantocid; Indic: பான்டோப்ரஸோல், पैंटोप्राजोल, ಪ್ಯಾಂಟೊಪ್ರಜೋಲ್)
  Cetirizine (brands: Okacet, Cetzine; Indic: செட்டிரிசின், सिटिरीज़िन, ಸೆಟಿರಿಜಿನ್)
  Azithromycin (brands: Azee, Azithral; Indic: அசித்ரோமைசின், एज़िथ्रोमाइसिन, ಅಜಿತ್ರೊಮೈಸಿನ್)
  Amoxicillin (brands: Mox; Indic: அமாக்சிசிலின், एमोक्सिसिलिन, ಅಮೋಕ್ಸಿಸಿಲಿನ್)
  Glimepiride (brands: Amaryl; Indic: கிளிமிபிரைட், ग्लिमेपिराइड, ಗ್ಲಿಮೆಪಿರೈಡ್)
- If the doctor clearly prescribes an unclear/misheard medicine or look-alike (e.g. "glyburide" or "glibenclamide" instead of Glimepiride), set name="unknown" and heardName to the exact heard drug word; otherwise set heardName=null.
- "Lipid test" (even if STT transcribed it as "Lipitor" right before "test" or "next week") is a test in followUp.tests ("lipid test"), NOT Atorvastatin.
- Merge repeated mentions of the same medicine into ONE entry keeping the most complete fields.
- Respect self-corrections ("X இல்ல, Y", "X no, Y", "X ಅಲ್ಲ, Y", "X नहीं, Y"): keep ONLY Y.
- Numbers: English words ("five"=5, "five hundred"=500, "six fifty"=650), Tamil (ஒன்னு/ஒண்ணு/ஒரு=1, ரெண்டு=2, மூணு=3), Hindi (एक=1, दो=2, तीन=3), Kannada (ಒಂದು=1, ಎರಡು=2, ಮೂರು=3).
- Timings: morning = காலை/காலையில/காலைல/सुबह/ಬೆಳಿಗ್ಗೆ; afternoon = மதியம்/दोपहर/ಮಧ್ಯಾಹ್ನ; night = night/ராத்திரி/இரவு/रात/शाम/ರಾತ್ರಿ.
- Food: after = சாப்பிட்டுட்டு அப்புறம்/சாப்பாட்டுக்கு அப்புறம்/खाने के बाद/ಊಟದ ನಂತರ; before = சாப்பாட்டுக்கு முன்னாடி/வெறும் வயித்துல/खाने से पहले/खाली पेट/ಊಟದ ಮೊದಲು.
- Durations: day/நாள்/दिन/ದಿನ = 1; week/வாரம்/हफ्ता/हफ्ते/ವಾರ = 7; month/மாசம்/महीना/महीने/ತಿಂಗಳು = 30. A single trailing duration (e.g. "ஒரு மாசத்துக்கு", "एक महीने तक", "ಒಂದು ತಿಂಗಳು") applies to earlier medicines that had no explicit duration.
- dose = tablets taken EACH time (usually 1). "Three times a day"/"மூணு வேளை"/"दिन में तीन बार"/"ಮೂರು ಸಲ" means three timing slots (morning, afternoon, night) with dose 1, never dose 3. Only set dose > 1 when the doctor says e.g. "two tablets each time".
- Do NOT silently fix out-of-range doses; report what was said so the safety checker flags it.
- Return inclusive [startWordIndex, endWordIndex] spans over the provided 0-based indexed word list.`;

export async function parseWithOpenAI(
  transcript: string,
  words?: WordInput[],
  opts?: BrainOptions,
  lang?: Lang,
): Promise<ParsedPlan & { provider: 'openai' }> {
  requireKey(opts);
  const tokens = tokenizeWords(transcript, words);
  const maxIdx = tokens.length - 1;

  const indexedWords = tokens.map((t, i) => `${i}: ${t}`).join('\n');
  const langLine = lang ? `Language hint: ${lang}\n` : '';
  const raw = await callOpenAiStructured<any>(
    PARSE_SYSTEM,
    `${langLine}Transcript:\n${transcript}\n\nIndexed words (0-based):\n${indexedWords}`,
    PARSE_JSON_SCHEMA,
    4000,
    opts,
  );

  if (!raw || !Array.isArray(raw.medicines)) throw new BrainUpstreamError('missing medicines array');

  const medicines: ParsedMedicineCard[] = [];
  for (const m of raw.medicines) {
    const rawName = str(m?.name).trim();
    const heardName = str(m?.heardName).trim();
    let resolvedName: string;
    if (rawName === 'unknown') {
      if (!heardName || isStopWord(heardName)) continue;
      resolvedName = heardName;
    } else {
      if (!rawName || isStopWord(rawName)) continue;
      resolvedName = rawName;
    }

    const timing = (Array.isArray(m?.timing) ? m.timing : []).filter((t: unknown): t is Timing =>
      TIMINGS.includes(t as Timing),
    );
    const food: Food = m?.food === 'before' || m?.food === 'after' ? m.food : 'any';
    const sourceText = str(m?.sourceText);
    const sourceSpan = coerceSpan(m?.sourceSpan, maxIdx) ?? findSpanForSubstring(tokens, sourceText);

    const fsRaw = m?.fieldSpans ?? {};
    const fieldSpans: MedicineFieldSpans = {};
    const nSpan = coerceSpan(fsRaw.name, maxIdx);
    const sSpan = coerceSpan(fsRaw.strengthMg, maxIdx);
    const dSpan = coerceSpan(fsRaw.dose, maxIdx);
    const tSpan = coerceSpan(fsRaw.timing, maxIdx);
    const fSpan = coerceSpan(fsRaw.food, maxIdx);
    const durSpan = coerceSpan(fsRaw.durationDays, maxIdx);
    if (nSpan) fieldSpans.name = nSpan;
    if (sSpan) fieldSpans.strengthMg = sSpan;
    if (dSpan) fieldSpans.dose = dSpan;
    if (tSpan) fieldSpans.timing = tSpan;
    if (fSpan) fieldSpans.food = fSpan;
    if (durSpan) fieldSpans.durationDays = durSpan;

    medicines.push({
      id: `m${medicines.length + 1}`,
      name: resolvedName,
      strengthMg: numOrNull(m?.strengthMg),
      dose: numOrNull(m?.dose) ?? 1,
      timing: [...new Set<Timing>(timing)],
      food,
      durationDays: numOrNull(m?.durationDays),
      sourceText,
      sourceSpan,
      fieldSpans: Object.keys(fieldSpans).length > 0 ? fieldSpans : undefined,
      matchScore: 0,
      candidates: [],
      status: rawName === 'unknown' ? 'amber' : 'unconfirmed',
      issues: [],
    });
  }

  const fRaw = raw.followUp ?? {};
  const fSourceText = str(fRaw.sourceText, transcript);
  const fSourceSpan = coerceSpan(fRaw.sourceSpan, maxIdx) ?? findSpanForSubstring(tokens, fSourceText);
  const fFieldSpans: ParsedFollowUpCard['fieldSpans'] = {};
  const testsSpan = coerceSpan(fRaw.fieldSpans?.tests, maxIdx);
  const daysSpan = coerceSpan(fRaw.fieldSpans?.followUpInDays, maxIdx);
  if (testsSpan) fFieldSpans.tests = testsSpan;
  if (daysSpan) fFieldSpans.followUpInDays = daysSpan;

  const coerced: ParsedPlan = {
    medicines,
    followUp: {
      id: 'followup',
      tests: Array.isArray(fRaw.tests) ? fRaw.tests.filter((x: unknown) => typeof x === 'string') : [],
      followUpInDays: numOrNull(fRaw.followUpInDays),
      sourceText: fSourceText,
      sourceSpan: fSourceSpan,
      fieldSpans: Object.keys(fFieldSpans).length > 0 ? fFieldSpans : undefined,
      status: 'unconfirmed',
      issues: [],
    },
    tokens,
  };

  // Validation, not a fallback: the model's plan is the plan. The rule parser only fills a field the
  // model left empty on a drug the model itself found (e.g. "Amlodipine five" → 5 mg).
  const rules = parsePlan(transcript, words, lang);
  for (const m of coerced.medicines) {
    const r = rules.medicines.find((x) => x.name.toLowerCase() === m.name.toLowerCase());
    if (!r) continue;
    if (m.strengthMg == null && r.strengthMg != null) {
      m.strengthMg = r.strengthMg;
      if (r.fieldSpans?.strengthMg) m.fieldSpans = { ...m.fieldSpans, strengthMg: r.fieldSpans.strengthMg };
    }
    if (m.durationDays == null && r.durationDays != null) m.durationDays = r.durationDays;
    if (m.timing.length === 0 && r.timing.length > 0) m.timing = r.timing;
    if ((m.food === 'any' || !m.food) && r.food && r.food !== 'any') m.food = r.food;
  }
  // Keep a test only if the transcript actually mentions it (the LLM sometimes invents a "lipid test").
  const said = transcript.toLowerCase();
  const TEST_CUES: Record<string, string[]> = {
    lipid: ['lipid', 'lipitor', 'cholesterol', 'கொலஸ்ட்ரால்', 'ಕೊಲೆಸ್ಟ್ರಾಲ್', 'कोलेस्ट्रॉल', 'लिपिड', 'ಲಿಪಿಡ್', 'லிப்பிட்'],
    sugar: ['sugar', 'சுகர்', 'ಶುಗರ್', 'शुगर', 'hba1c', 'glucose'],
  };
  coerced.followUp.tests = coerced.followUp.tests.filter((t) => {
    const key = Object.keys(TEST_CUES).find((k) => t.toLowerCase().includes(k));
    return key ? TEST_CUES[key].some((c) => said.includes(c)) : true;
  });
  if (coerced.followUp.tests.length === 0 && rules.followUp.tests.length > 0) coerced.followUp.tests = rules.followUp.tests;
  if (coerced.followUp.followUpInDays == null && rules.followUp.followUpInDays != null)
    coerced.followUp.followUpInDays = rules.followUp.followUpInDays;

  return { ...dedupePlan(normalizePlan(coerced)), provider: 'openai' };
}

// ============================================================================
// 2. Classify follow-up reply (OpenAI; deterministic red-flag/108 layer first)
// ============================================================================

const CLASSIFY_SYSTEM = `You classify an Indian patient's spoken reply (Tamil, Hindi, Kannada, or English) to a medicine reminder.
Intents:
- "taken": took the tablet with NO symptom/problem (e.g. சாப்டேன், சாப்பிட்டேன், ले ली, खा ली, ತಗೊಂಡೆ).
- "not_yet": will take later (e.g. அப்புறம், बाद में, ಆಮೇಲೆ).
- "skipped": missed / forgot / ran out (e.g. மறந்துட்டேன், भूल गई, ಮರೆತುಹೋಯಿತು).
- "problem": ANY symptom, dizziness (தலை சுத்துது, चक्कर आ रहा है, ತಲೆ ಸುತ್ತುತ್ತೆ), vomiting (வாந்தி, उल्टी, ವಾಂತಿ), chest pain (நெஞ்சு வலி, सीने में दर्द, ಎದೆ ನೋವು), breathing trouble (மூச்சு, सांस फूलना), fainting (மயக்கம், बेहोश) — even if they ALSO took the tablet!
  When they took the tablet AND have a symptom, set intent="problem", tookDose=true, hasProblem=true, escalate=true.
- "unclear": cannot tell.
"reply" must be one short, warm sentence in the patient's own script (Tamil, Hindi, or Kannada). For emergencies (chest pain, breathing trouble, fainting/unconsciousness), set severity="emergency" and tell them to call 108. Never give medical advice.`;

const VALID_INTENTS = new Set(['taken', 'not_yet', 'skipped', 'problem', 'unclear']);

export async function classifyWithOpenAI(
  words: string,
  dose?: Partial<DoseEvent>,
  opts?: BrainOptions,
  lang?: Lang,
): Promise<RichFollowUpResult & { provider: 'openai' | 'safety' }> {
  requireKey(opts);
  const ruleResult = classifyFollowUp(words, dose, lang);

  // Safety layer: red flags (chest pain, breathlessness, fainting → 108) are detected deterministically
  // and answered at once. The model never gets the chance to downplay or delay an emergency.
  if (ruleResult.emergency) {
    return { ...ruleResult, provider: 'safety' };
  }

  const langLine = lang ? `Language: ${lang}\n` : '';
  const ctx = `${langLine}Reminder: ${dose?.medicineName ?? 'tablet'} (${dose?.timing ?? 'scheduled'}).\nPatient reply:\n${words}`;
  const raw = await callOpenAiStructured<any>(CLASSIFY_SYSTEM, ctx, CLASSIFY_JSON_SCHEMA, 1200, opts);

  if (!raw || !VALID_INTENTS.has(raw.intent)) throw new BrainUpstreamError('invalid intent');

  const tookDose = Boolean(raw.tookDose || ruleResult.tookDose);
  const hasProblem = Boolean(raw.hasProblem || raw.intent === 'problem' || ruleResult.hasProblem);
  const intent = hasProblem ? 'problem' : (raw.intent as RichFollowUpResult['intent']);
  const escalate = Boolean(raw.escalate || hasProblem || ruleResult.escalate);
  const severity =
    raw.severity === 'emergency' || ruleResult.severity === 'emergency'
      ? 'emergency'
      : escalate
        ? 'flag'
        : 'none';

  const intents: RichFollowUpResult['intents'] = [];
  if (tookDose) intents.push('taken');
  if (hasProblem) intents.push('problem');
  if (intents.length === 0 && (intent === 'not_yet' || intent === 'skipped')) intents.push(intent);

  return {
    intent,
    reply: str(raw.reply, ruleResult.reply),
    escalate,
    tookDose,
    hasProblem,
    intents: intents.length > 0 ? intents : undefined,
    severity,
    emergency: severity === 'emergency',
    symptom: typeof raw.symptom === 'string' && raw.symptom ? raw.symptom : ruleResult.symptom,
    provider: 'openai',
  };
}

// ============================================================================
// 3. Patient Q&A (confirmed cards only; OpenAI; deterministic red-flag/108 layer first)
// ============================================================================

const ANSWER_SYSTEM = `You answer a patient's question strictly from the CONFIRMED prescription cards provided (Tamil, Hindi, Kannada, or English).
Rules:
- NEVER invent medical advice, never extrapolate beyond the confirmed fields.
- If the question mentions chest pain (நெஞ்சு வலி / सीने में दर्द / ಎದೆ ನೋವು), breathing trouble (மூச்சு / सांस फूलना), or fainting/unconsciousness (மயக்கம் / बेहोश): kind="emergency", mention 108.
- If the question asks about side effects, stopping/changing doses, unlisted medicines, or missing fields: kind="refer", tell them to call the clinic.
- If answered by a confirmed card, set kind="answer", cardId to that card's exact id, field to the matching field, and reply in short warm Tamil, Hindi, or Kannada matching the question's language.`;

export async function answerWithOpenAI(
  question: string,
  plan: Plan,
  opts?: BrainOptions,
  lang?: Lang,
): Promise<RichPatientAnswer & { provider: 'openai' | 'safety' }> {
  requireKey(opts);
  // Used only for its deterministic red-flag check and for the patient-language wording of replies.
  const ruleAnswer = answerQuestion(question, plan, lang);

  // Safety layer: a red-flag question gets 108 at once, before (and without) the model.
  if (isEmergencyText(question) || ruleAnswer.kind === 'emergency') {
    return { ...ruleAnswer, provider: 'safety' };
  }

  const confirmedMeds = (plan.medicines as ParsedMedicineCard[]).filter((m) => m.status === 'confirmed');
  const confirmedFollowUp =
    plan.followUp?.status === 'confirmed' ? (plan.followUp as ParsedFollowUpCard) : null;

  // Nothing confirmed means nothing may be answered: refer to the clinic (product rule 4).
  if (confirmedMeds.length === 0 && !confirmedFollowUp) {
    return { kind: 'refer', reply: 'Clinic-க்கு call பண்ணுங்க.', callClinic: true, provider: 'safety' };
  }

  // Only expose confirmed cards to OpenAI — never unconfirmed data
  const safeContext = {
    medicines: confirmedMeds.map((m) => ({
      id: m.id,
      name: m.name,
      strengthMg: m.strengthMg,
      dose: m.dose,
      timing: m.timing,
      food: m.food,
      durationDays: m.durationDays,
    })),
    followUp: confirmedFollowUp
      ? { id: 'followup', tests: confirmedFollowUp.tests, followUpInDays: confirmedFollowUp.followUpInDays }
      : null,
  };

  const langLine = lang ? `Language: ${lang}\n` : '';
  const raw = await callOpenAiStructured<any>(
    ANSWER_SYSTEM,
    `${langLine}Confirmed plan:\n${JSON.stringify(safeContext)}\n\nPatient question:\n${question}`,
    ANSWER_JSON_SCHEMA,
    1200,
    opts,
  );

  if (!raw || !['answer', 'refer', 'emergency', 'unclear'].includes(raw.kind)) {
    throw new BrainUpstreamError('invalid answer kind');
  }

  if (raw.kind === 'emergency') {
    return {
      kind: 'emergency',
      reply: str(raw.reply, ruleAnswer.reply || '108'),
      emergencyNumber: '108',
      callClinic: true,
      provider: 'openai',
    };
  }

  if (raw.kind === 'refer') {
    return {
      kind: 'refer',
      reply: str(raw.reply, 'Clinic-க்கு call பண்ணுங்க.'),
      callClinic: true,
      provider: 'openai',
    };
  }

  if (raw.kind === 'answer') {
    const cardId = typeof raw.cardId === 'string' ? raw.cardId : undefined;
    const field = (typeof raw.field === 'string' ? raw.field : 'all') as AnswerField;

    if (cardId === 'followup' && confirmedFollowUp) {
      const span =
        field === 'tests'
          ? confirmedFollowUp.fieldSpans?.tests
          : field === 'followUpInDays'
            ? confirmedFollowUp.fieldSpans?.followUpInDays
            : undefined;
      return {
        kind: 'answer',
        reply: str(raw.reply, ruleAnswer.reply),
        cardId: 'followup',
        field,
        sourceSpan: span ?? confirmedFollowUp.sourceSpan,
        cardSourceSpan: confirmedFollowUp.sourceSpan,
        sourceText: confirmedFollowUp.sourceText,
        provider: 'openai',
      };
    }

    const med = confirmedMeds.find((m) => m.id === cardId);
    if (!med) throw new BrainUpstreamError('cardId not in confirmed cards');
    const medFieldSpan =
      field !== 'all' && field !== 'tests' && field !== 'followUpInDays'
        ? med.fieldSpans?.[field]
        : undefined;
    return {
      kind: 'answer',
      reply: str(raw.reply, ruleAnswer.reply),
      cardId: med.id,
      field,
      sourceSpan: medFieldSpan ?? med.sourceSpan,
      cardSourceSpan: med.sourceSpan,
      sourceText: med.sourceText,
      provider: 'openai',
    };
  }

  return {
    kind: 'unclear',
    reply: str(raw.reply, ruleAnswer.reply),
    suggestions: ruleAnswer.suggestions,
    provider: 'openai',
  };
}

// ============================================================================
// Express Router (mount at /api)
// ============================================================================

// Caps keep one request from pinning the CPU (a real visit is ~1-2k chars / a few hundred words).
const MAX_TEXT = 8000;
const MAX_WORDS = 1500;

/**
 * Async handler wrapper. No key → 503 "key not set"; an OpenAI failure → 502 "couldn't read that";
 * any other throw (malformed input) → 400. A request always gets an answer.
 */
const safe =
  (h: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response) =>
    h(req, res).catch((e: unknown) => {
      if (res.headersSent) return;
      if (e instanceof BrainKeyMissingError) {
        return res.status(503).json({ error: 'key not set', missing: ['OPENAI_API_KEY'] });
      }
      console.warn(`[brain] ${req.path}: ${e instanceof Error ? e.message : String(e)}`);
      if (e instanceof BrainUpstreamError) return res.status(502).json({ error: "couldn't read that" });
      res.status(400).json({ error: 'bad request' });
    });

export function createBrainRouter(opts?: BrainOptions): Router {
  const router = Router();
  router.use(express.json({ limit: '1mb' }));
  // Every brain endpoint needs OpenAI. Answer "key not set" before even looking at the body.
  router.use(['/parse', '/classify', '/answer'], (_req, res, next) => {
    if (!brainKeySet(opts)) return res.status(503).json({ error: 'key not set', missing: ['OPENAI_API_KEY'] });
    next();
  });

  /** POST /parse { transcript, text?, words?, lang? } → ParsedPlan & { provider } */
  router.post(
    '/parse',
    safe(async (req: Request, res: Response) => {
      const rawTranscript =
        typeof req.body?.transcript === 'string'
          ? req.body.transcript
          : typeof req.body?.text === 'string'
            ? req.body.text
            : '';
      const transcript = rawTranscript.trim().slice(0, MAX_TEXT);
      const words = Array.isArray(req.body?.words)
        ? (req.body.words as unknown[])
            .filter(
              (w): w is WordInput =>
                typeof w === 'string' ||
                (!!w && typeof w === 'object' && typeof (w as { text?: unknown }).text === 'string'),
            )
            .slice(0, MAX_WORDS)
        : undefined;
      if (!transcript && (!words || words.length === 0)) {
        return res.status(400).json({ error: 'transcript required' });
      }
      const lang = parseLangParam(req.body?.lang);
      const text = transcript || tokenizeWords('', words).join(' ');
      const out = await parseWithOpenAI(text, words, opts, lang);
      return res.json(out);
    }),
  );

  /** POST /classify { words, dose?, lang? } → RichFollowUpResult & { provider } */
  router.post(
    '/classify',
    safe(async (req: Request, res: Response) => {
      const words = typeof req.body?.words === 'string' ? req.body.words.trim().slice(0, MAX_TEXT) : '';
      if (!words) {
        return res.status(400).json({ error: 'words required' });
      }
      const dose = req.body?.dose && typeof req.body.dose === 'object' ? (req.body.dose as Partial<DoseEvent>) : undefined;
      const lang = parseLangParam(req.body?.lang);
      const out = await classifyWithOpenAI(words, dose, opts, lang);
      return res.json(out);
    }),
  );

  /** POST /answer { question, q?, plan, lang? } → RichPatientAnswer & { provider } */
  router.post(
    '/answer',
    safe(async (req: Request, res: Response) => {
      const question = (
        typeof req.body?.question === 'string'
          ? req.body.question.trim()
          : typeof req.body?.q === 'string'
            ? req.body.q.trim()
            : ''
      ).slice(0, MAX_TEXT);
      const plan = req.body?.plan as Plan | undefined;
      if (!question) {
        return res.status(400).json({ error: 'question required' });
      }
      if (
        !plan ||
        !Array.isArray(plan.medicines) ||
        !plan.followUp ||
        typeof plan.followUp !== 'object' ||
        !plan.medicines.every((m) => !!m && typeof m === 'object' && Array.isArray(m.timing))
      ) {
        return res.status(400).json({ error: 'valid plan required' });
      }
      const lang = parseLangParam(req.body?.lang);
      const out = await answerWithOpenAI(question, plan, opts, lang);
      return res.json(out);
    }),
  );

  return router;
}

export const brainRouter: Router = createBrainRouter();
export default brainRouter;
