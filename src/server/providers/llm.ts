// LLM layer for /api/parse and /api/classify. Order: Anthropic → OpenAI (an error falls through).
// Raw fetch, no SDK dependency, by project rule.
import type { DoseEvent, Food, FollowUpResult, MedicineCard, Plan, Timing } from '../../shared/types';
import { normalizePlan } from '../../shared/parser';
import { ProviderError, env, fetchOk } from '../env';
import { openaiChat } from './openai';

export function llmProvider(): 'anthropic' | 'openai' | null {
  return env('ANTHROPIC_API_KEY') ? 'anthropic' : env('OPENAI_API_KEY') ? 'openai' : null;
}

interface ClaudeResponse {
  content?: { type: string; text?: string }[];
  stop_reason?: string;
}

async function callClaude(system: string, user: string, maxTokens: number): Promise<string> {
  const key = env('ANTHROPIC_API_KEY');
  if (!key) throw new ProviderError('anthropic', 'key not set');
  const base = {
    model: env('ANTHROPIC_MODEL') ?? 'claude-sonnet-5-5',
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: user }],
  };
  const send = (body: object) =>
    fetchOk(
      'anthropic',
      'https://api.anthropic.com/v1/messages',
      {
        method: 'POST',
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      60_000,
    );
  let res: Response;
  try {
    // Low effort keeps extraction fast; some models reject `effort`, so retry plain on a 400.
    res = await send({ ...base, output_config: { effort: 'low' } });
  } catch (e) {
    if (e instanceof ProviderError && e.status === 400) res = await send(base);
    else throw e;
  }
  const j = (await res.json()) as ClaudeResponse;
  if (j.stop_reason === 'refusal') throw new ProviderError('anthropic', 'refused');
  return (j.content ?? [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('');
}

/** Try each configured LLM in order. */
async function complete(system: string, user: string, maxTokens: number): Promise<string> {
  let last: unknown = new ProviderError('llm', 'key not set');
  if (env('ANTHROPIC_API_KEY')) {
    try {
      return await callClaude(system, user, maxTokens);
    } catch (e) {
      last = e;
      console.warn(`[llm] ${(e as Error).message} → trying next provider`);
    }
  }
  const oai = env('OPENAI_API_KEY');
  if (oai) {
    // Reasoning tokens count against max_completion_tokens, so give it headroom.
    return openaiChat(system, user, Math.max(maxTokens, 4000), oai);
  }
  throw last;
}

/** Pull a JSON object out of model text, tolerating ```json fences and surrounding prose. */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const s = fenced ? fenced[1] : text;
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object in reply');
  return JSON.parse(s.slice(start, end + 1));
}

async function askJson<T>(system: string, user: string, maxTokens: number, coerce: (v: any) => T): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const prompt =
      attempt === 0 ? user : `${user}\n\nYour previous reply was not valid JSON. Reply with ONLY the JSON object, nothing else.`;
    const text = await complete(system, prompt, maxTokens);
    try {
      return coerce(extractJson(text));
    } catch (e) {
      lastErr = e;
      console.warn(`[anthropic] invalid JSON (attempt ${attempt + 1}): ${(e as Error).message}`);
    }
  }
  throw new ProviderError('anthropic', `invalid JSON after retry: ${(lastErr as Error)?.message}`);
}

// ---------- /api/parse ----------

const PARSE_SYSTEM = `You extract a prescription from what a Tamil Nadu general practitioner said to a patient.
The speech is Tanglish: Tamil and English mixed, often in Roman script, with English drug names and possible speech-recognition errors.
Useful Tamil: kaalai/morning, madhiyam/afternoon, raathiri/iravu/night, saapaatukku munnadi=before food, saapaatukku apram/pinnadi=after food,
oru/onnu=1, rendu=2, moonu=3, naal=days, vaaram=week, maasam=month, maathirai=tablet, test/sugar test, thirumba vaanga=come back.
"1-0-1" means morning and night. "twice a day" means morning and night. "thrice" means morning, afternoon and night. "OD" morning, "BD" morning+night, "TDS" all three, "HS" night.

Reply with ONLY one JSON object, no prose, exactly this schema:
{
  "medicines": [
    {
      "name": string,            // drug name as best you can tell, canonical generic or brand spelling, e.g. "Metformin"
      "strengthMg": number|null, // e.g. 500; null if not said
      "dose": number,            // tablets each time, default 1
      "timing": ("morning"|"afternoon"|"night")[],
      "food": "before"|"after"|"any",
      "durationDays": number|null, // "one week" = 7, "one month" = 30
      "sourceText": string       // the exact words from the transcript this medicine came from
    }
  ],
  "followUp": {
    "tests": string[],           // e.g. ["sugar test"]
    "followUpInDays": number|null,
    "sourceText": string
  }
}
Do not invent medicines that were not said. Do not correct a dose you think is wrong: report what was said; a later safety check flags it.`;

const TIMINGS: Timing[] = ['morning', 'afternoon', 'night'];
const num = (v: unknown): number | null => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' && v.trim() && isFinite(+v) ? +v : null);
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);

function coercePlan(v: any, transcript: string): Plan {
  if (!v || typeof v !== 'object' || !Array.isArray(v.medicines)) throw new Error('missing medicines[]');
  const medicines: MedicineCard[] = v.medicines.map((m: any, i: number) => {
    const timing = (Array.isArray(m?.timing) ? m.timing : []).filter((t: unknown): t is Timing => TIMINGS.includes(t as Timing));
    const food: Food = m?.food === 'before' || m?.food === 'after' ? m.food : 'any';
    return {
      id: `m${i + 1}`,
      name: str(m?.name, 'Unknown'),
      strengthMg: num(m?.strengthMg),
      dose: num(m?.dose) ?? 1,
      timing: [...new Set<Timing>(timing)],
      food,
      durationDays: num(m?.durationDays),
      sourceText: str(m?.sourceText),
      matchScore: 0,
      candidates: [],
      status: 'unconfirmed',
      issues: [],
    };
  });
  const f = v.followUp ?? {};
  return {
    medicines,
    followUp: {
      id: 'followup',
      tests: Array.isArray(f.tests) ? f.tests.filter((t: unknown) => typeof t === 'string') : [],
      followUpInDays: num(f.followUpInDays),
      sourceText: str(f.sourceText, transcript),
      status: 'unconfirmed',
      issues: [],
    },
  };
}

export async function parsePlanLLM(transcript: string): Promise<Plan> {
  const plan = await askJson(PARSE_SYSTEM, `Transcript:\n"""${transcript}"""`, 4000, (v) => coercePlan(v, transcript));
  return normalizePlan(plan);
}

// ---------- /api/classify ----------

const CLASSIFY_SYSTEM = `You classify an elderly Tamil patient's spoken reply to a medicine reminder. The reply may be Tamil, Tanglish or English.
Intents:
- "taken": they took it (e.g. "saapten", "potten", "yes took it", "aachu")
- "not_yet": not yet but will (e.g. "innum illa", "apram saapdren", "later")
- "skipped": decided not to / missed it / ran out (e.g. "maranthuten", "saapdala", "mathirai theernthu pochu")
- "problem": any symptom or side effect or worry (e.g. "thala suththudhu" dizzy, "vaanthi" vomiting, "mayakkam", "nenju vali" chest pain, rash, low sugar)
- "unclear": cannot tell
Reply with ONLY one JSON object, exactly:
{"intent": "taken"|"not_yet"|"skipped"|"problem"|"unclear", "reply": string, "escalate": boolean}
"reply" is one short, warm sentence in simple Tanglish (Roman script) addressed to the patient as "amma". Never give medical advice or change a dose.
"escalate" is true for "problem" and for anything that sounds urgent; otherwise false.`;

const INTENTS = ['taken', 'not_yet', 'skipped', 'problem', 'unclear'] as const;

function coerceFollowUp(v: any): FollowUpResult {
  if (!v || typeof v !== 'object' || !INTENTS.includes(v.intent)) throw new Error('bad intent');
  return { intent: v.intent, reply: str(v.reply), escalate: v.intent === 'problem' ? true : !!v.escalate };
}

export async function classifyLLM(words: string, dose: Partial<DoseEvent>): Promise<FollowUpResult> {
  const ctx = `Reminder was for: ${dose.medicineName ?? 'a tablet'} (${dose.timing ?? ''}).\nPatient said:\n"""${words}"""`;
  return askJson(CLASSIFY_SYSTEM, ctx, 1000, coerceFollowUp);
}
