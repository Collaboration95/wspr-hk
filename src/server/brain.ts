// Express Router for Sollu's brain endpoints (mounted at /api by the voice/server agent):
//   POST /parse    { transcript, words? }   → ParsedPlan & { provider: 'rules' | 'openai' }
//   POST /classify { words, dose? }         → RichFollowUpResult & { provider: 'rules' | 'openai' }
//   POST /answer   { question, plan }       → RichPatientAnswer & { provider: 'rules' | 'openai' }
//
// Default path is RULE-BASED (no keys needed, deterministic, instant).
// OpenAI Structured Outputs runs ONLY when explicitly enabled via `BRAIN=openai` AND `OPENAI_API_KEY` is set,
// using `OPENAI_MODEL` (default 'gpt-5-mini'), and falls back cleanly to rules on any error.
// Plain fetch only; zero extra dependencies; never logs keys.

import express, { Router, type Request, type Response } from 'express';
import { answerQuestion, isEmergencyText, type AnswerField, type RichPatientAnswer } from '../shared/answers';
import { classifyFollowUp, type RichFollowUpResult } from '../shared/followup';
import {
  findSpanForSubstring,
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
import type { DoseEvent, Food, Plan, Timing } from '../shared/types';
import { env } from './env';

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';
const DEFAULT_MODEL = 'gpt-5-mini';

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

/** True only when BRAIN=openai is explicitly enabled AND OPENAI_API_KEY is configured. */
export function isOpenAiBrainEnabled(opts?: BrainOptions): boolean {
  const get = resolveEnv(opts);
  return get('BRAIN')?.toLowerCase() === 'openai' && Boolean(get('OPENAI_API_KEY'));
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
          required: ['name', 'strengthMg', 'dose', 'timing', 'food', 'durationDays', 'sourceText', 'sourceSpan', 'fieldSpans'],
          properties: {
            name: { type: 'string' },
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
// Low-level OpenAI Structured Outputs call (plain fetch, no key logging)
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
  if (!key) throw new Error('OPENAI_API_KEY not set');

  const model = get('OPENAI_MODEL') ?? DEFAULT_MODEL;
  const fetchFn = opts?.fetchImpl ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? 25_000;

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

  let res: globalThis.Response;
  try {
    res = await post({ ...baseBody, reasoning_effort: 'low' });
  } catch (e) {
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
// 1. Parse (default rules; OpenAI only when BRAIN=openai + OPENAI_API_KEY)
// ============================================================================

const PARSE_SYSTEM = `You extract a structured outpatient prescription from a doctor speaking naturally in Tamil script + English (or Tanglish, or Kannada + English).
Rules:
- Respect self-corrections ("X இல்ல, Y", "X illa, Y", "X no, Y", "X ಅಲ್ಲ, Y"): keep ONLY Y.
- Handle spoken English numbers ("five" = 5, "five hundred" = 500), Tamil numbers (ஒன்னு/ஒண்ணு/ஒரு = 1, ரெண்டு = 2, மூணு = 3), Kannada numbers (ಒಂದು = 1, ಎರಡು = 2).
- "சாப்பிட்டுட்டு அப்புறம்" / "சாப்பாட்டுக்கு அப்புறம்" / "ಊಟದ ನಂತರ" = "after"; "சாப்பாட்டுக்கு முன்னாடி" / "ಊಟದ ಮೊದಲು" = "before".
- A standalone trailing duration sentence (e.g. "ஆ, ஒரு மாசத்துக்கு.") applies to medicines whose duration wasn't already specified.
- Do NOT invent medicines or silently fix out-of-range doses; report what was said so the safety checker flags it.
- Return inclusive [startWordIndex, endWordIndex] spans over the provided 0-based indexed word list.`;

export async function parseWithFallback(
  transcript: string,
  words?: WordInput[],
  opts?: BrainOptions,
): Promise<ParsedPlan & { provider: 'rules' | 'openai' }> {
  const tokens = tokenizeWords(transcript, words);
  const maxIdx = tokens.length - 1;

  if (!isOpenAiBrainEnabled(opts)) {
    return { ...parsePlan(transcript, words), provider: 'rules' };
  }

  try {
    const indexedWords = tokens.map((t, i) => `${i}: ${t}`).join('\n');
    const raw = await callOpenAiStructured<any>(
      PARSE_SYSTEM,
      `Transcript:\n${transcript}\n\nIndexed words (0-based):\n${indexedWords}`,
      PARSE_JSON_SCHEMA,
      4000,
      opts,
    );

    if (!raw || !Array.isArray(raw.medicines)) throw new Error('missing medicines array');

    const medicines: ParsedMedicineCard[] = raw.medicines.map((m: any, i: number) => {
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

      return {
        id: `m${i + 1}`,
        name: str(m?.name, 'Unknown'),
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
        status: 'unconfirmed',
        issues: [],
      };
    });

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

    return { ...normalizePlan(coerced), provider: 'openai' };
  } catch (e) {
    console.warn(`[brain/parse] openai fallback to rules: ${(e as Error).message}`);
    return { ...parsePlan(transcript, words), provider: 'rules' };
  }
}

// ============================================================================
// 2. Classify follow-up reply (default rules; OpenAI only when BRAIN=openai)
// ============================================================================

const CLASSIFY_SYSTEM = `You classify an elderly Tamil or Kannada patient's spoken reply to a medicine reminder.
Intents:
- "taken": took the tablet with NO symptom/problem.
- "not_yet": will take later.
- "skipped": missed / forgot / ran out.
- "problem": ANY symptom, dizziness (தல/தலை சுத்துது), vomiting (வாந்தி), chest pain (நெஞ்சு வலி), fainting (மயக்கம்), feeling unwell — even if they ALSO took the tablet!
  When they took the tablet AND have a symptom, set intent="problem", tookDose=true, hasProblem=true, escalate=true.
- "unclear": cannot tell.
"reply" must be one short, warm Tamil-script sentence ("நன்றி அம்மா 🙏" / "Dr. Priya-க்கு சொல்லிட்டோம்."). For emergencies (chest pain, breathing trouble, fainting), set severity="emergency" and tell them to call 108. Never give medical advice.`;

const VALID_INTENTS = new Set(['taken', 'not_yet', 'skipped', 'problem', 'unclear']);

export async function classifyWithFallback(
  words: string,
  dose?: Partial<DoseEvent>,
  opts?: BrainOptions,
): Promise<RichFollowUpResult & { provider: 'rules' | 'openai' }> {
  const ruleResult = classifyFollowUp(words, dose);

  // Safety-first: emergencies always return immediately via rules without network latency
  if (ruleResult.emergency || !isOpenAiBrainEnabled(opts)) {
    return { ...ruleResult, provider: 'rules' };
  }

  try {
    const ctx = `Reminder: ${dose?.medicineName ?? 'tablet'} (${dose?.timing ?? 'scheduled'}).\nPatient reply:\n${words}`;
    const raw = await callOpenAiStructured<any>(CLASSIFY_SYSTEM, ctx, CLASSIFY_JSON_SCHEMA, 1200, opts);

    if (!raw || !VALID_INTENTS.has(raw.intent)) throw new Error('invalid intent');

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
  } catch (e) {
    console.warn(`[brain/classify] openai fallback to rules: ${(e as Error).message}`);
    return { ...ruleResult, provider: 'rules' };
  }
}

// ============================================================================
// 3. Patient Q&A (default rules; OpenAI only when BRAIN=openai; confirmed-only!)
// ============================================================================

const ANSWER_SYSTEM = `You answer a patient's question strictly from the CONFIRMED prescription cards provided.
Rules:
- NEVER invent medical advice, never extrapolate beyond the confirmed fields.
- If the question is about chest pain, breathing trouble, fainting/unconsciousness: kind="emergency", mention 108.
- If the question asks about side effects, stopping/changing doses, unlisted medicines, or missing fields: kind="refer", tell them "Clinic-க்கு call பண்ணுங்க".
- If answered by a confirmed card, set kind="answer", cardId to that card's exact id, field to the matching field, and reply in short warm Tamil script (or Kannada if asked in Kannada).`;

export async function answerWithFallback(
  question: string,
  plan: Plan,
  opts?: BrainOptions,
): Promise<RichPatientAnswer & { provider: 'rules' | 'openai' }> {
  const ruleAnswer = answerQuestion(question, plan);

  // Emergencies and default rules path never call the LLM
  if (isEmergencyText(question) || ruleAnswer.kind === 'emergency' || !isOpenAiBrainEnabled(opts)) {
    return { ...ruleAnswer, provider: 'rules' };
  }

  const confirmedMeds = (plan.medicines as ParsedMedicineCard[]).filter((m) => m.status === 'confirmed');
  const confirmedFollowUp =
    plan.followUp?.status === 'confirmed' ? (plan.followUp as ParsedFollowUpCard) : null;

  if (confirmedMeds.length === 0 && !confirmedFollowUp) {
    return { ...ruleAnswer, provider: 'rules' };
  }

  try {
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

    const raw = await callOpenAiStructured<any>(
      ANSWER_SYSTEM,
      `Confirmed plan:\n${JSON.stringify(safeContext)}\n\nPatient question:\n${question}`,
      ANSWER_JSON_SCHEMA,
      1200,
      opts,
    );

    if (!raw || !['answer', 'refer', 'emergency', 'unclear'].includes(raw.kind)) {
      throw new Error('invalid answer kind');
    }

    if (raw.kind === 'emergency') {
      return {
        kind: 'emergency',
        reply: str(raw.reply, 'இது அவசர நிலை! உடனே hospital-க்கு போங்க · 108-க்கு call பண்ணுங்க.'),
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
      if (!med) throw new Error('cardId not in confirmed cards');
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
  } catch (e) {
    console.warn(`[brain/answer] openai fallback to rules: ${(e as Error).message}`);
    return { ...ruleAnswer, provider: 'rules' };
  }
}

// ============================================================================
// Express Router (mount at /api)
// ============================================================================

// Caps keep one request from pinning the CPU (a real visit is ~1-2k chars / a few hundred words).
const MAX_TEXT = 8000;
const MAX_WORDS = 1500;

/** Async handler wrapper: a throw on malformed input becomes a 400 instead of a request that never answers. */
const safe =
  (h: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response) =>
    h(req, res).catch((e: unknown) => {
      console.warn(`[brain] ${req.path}: ${e instanceof Error ? e.message : String(e)}`);
      if (!res.headersSent) res.status(400).json({ error: 'bad request' });
    });

export function createBrainRouter(opts?: BrainOptions): Router {
  const router = Router();
  router.use(express.json({ limit: '1mb' }));

  /** POST /parse { transcript, words? } → ParsedPlan & { provider } */
  router.post('/parse', safe(async (req: Request, res: Response) => {
    const transcript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim().slice(0, MAX_TEXT) : '';
    const words = Array.isArray(req.body?.words)
      ? (req.body.words as unknown[])
          .filter(
            (w): w is WordInput =>
              typeof w === 'string' || (!!w && typeof w === 'object' && typeof (w as { text?: unknown }).text === 'string'),
          )
          .slice(0, MAX_WORDS)
      : undefined;
    if (!transcript && (!words || words.length === 0)) {
      return res.status(400).json({ error: 'transcript required' });
    }
    const text = transcript || tokenizeWords('', words).join(' ');
    const out = await parseWithFallback(text, words, opts);
    return res.json(out);
  }));

  /** POST /classify { words, dose? } → RichFollowUpResult & { provider } */
  router.post('/classify', safe(async (req: Request, res: Response) => {
    const words = typeof req.body?.words === 'string' ? req.body.words.trim().slice(0, MAX_TEXT) : '';
    if (!words) {
      return res.status(400).json({ error: 'words required' });
    }
    const dose = req.body?.dose && typeof req.body.dose === 'object' ? (req.body.dose as Partial<DoseEvent>) : undefined;
    const out = await classifyWithFallback(words, dose, opts);
    return res.json(out);
  }));

  /** POST /answer { question, plan } → RichPatientAnswer & { provider } */
  router.post('/answer', safe(async (req: Request, res: Response) => {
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
    if (!plan || !Array.isArray(plan.medicines) || !plan.followUp || typeof plan.followUp !== 'object' ||
        !plan.medicines.every((m) => !!m && typeof m === 'object' && Array.isArray(m.timing))) {
      return res.status(400).json({ error: 'valid plan required' });
    }
    const out = await answerWithFallback(question, plan, opts);
    return res.json(out);
  }));

  return router;
}

export const brainRouter: Router = createBrainRouter();
export default brainRouter;
