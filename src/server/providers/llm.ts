// Legacy LLM adapter (kept for compatibility; primary /api/parse & /api/classify are served by src/server/brain.ts).
// Order: Anthropic → OpenAI (an error falls through). Raw fetch, no SDK dependency.
import type { DoseEvent, Food, FollowUpResult, MedicineCard, Plan, Timing } from '../../shared/types';
import { CANONICAL_DRUG_NAMES } from '../../shared/drugs';
import { dedupePlan, normalizePlan } from '../../shared/parser';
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
      10_000,
    );
  let res: Response;
  try {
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
      console.warn(`[llm] invalid JSON (attempt ${attempt + 1}): ${(e as Error).message}`);
    }
  }
  throw new ProviderError('llm', `invalid JSON after retry: ${(lastErr as Error)?.message}`);
}

// ---------- /api/parse ----------

const PARSE_SYSTEM = `You extract a prescription from an Indian doctor speaking Tamil + English, Hindi + English, or Kannada + English.
ONLY extract medicines the doctor explicitly prescribes. Ignore ordinary conversational words, fillers, greetings, and advice.
Supported canonical medicines: ${CANONICAL_DRUG_NAMES.join(', ')}.
Merge repeated mentions of the same medicine into one entry with the most complete fields.
"Lipid test" (even if transcribed as "Lipitor" before "test" or "next week") is a test, NOT Atorvastatin.

Reply with ONLY one JSON object, no prose, exactly this schema:
{
  "medicines": [
    {
      "name": string,
      "strengthMg": number|null,
      "dose": number,
      "timing": ("morning"|"afternoon"|"night")[],
      "food": "before"|"after"|"any",
      "durationDays": number|null,
      "sourceText": string
    }
  ],
  "followUp": {
    "tests": string[],
    "followUpInDays": number|null,
    "sourceText": string
  }
}
Do not invent medicines that were not said. Do not silently fix an out-of-range dose: report what was said so the safety checker flags it.`;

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
  return dedupePlan(normalizePlan(plan));
}

// ---------- /api/classify ----------

const CLASSIFY_SYSTEM = `You classify an Indian patient's spoken reply (Tamil, Hindi, Kannada, or English) to a medicine reminder.
Intents:
- "taken": they took it (e.g. "சாப்டேன்", "ले ली", "ತಗೊಂಡೆ", "taken")
- "not_yet": not yet but will (e.g. "அப்புறம்", "बाद में", "ಆಮೇಲೆ", "later")
- "skipped": missed it / ran out (e.g. "மறந்துட்டேன்", "भूल गई", "ಮರೆತುಹೋಯಿತು")
- "problem": any symptom or side effect (e.g. "தலை சுத்துது", "चक्कर आ रहा है", "ತಲೆ ಸುತ್ತುತ್ತೆ", chest pain, vomiting, fainting)
- "unclear": cannot tell
Reply with ONLY one JSON object, exactly:
{"intent": "taken"|"not_yet"|"skipped"|"problem"|"unclear", "reply": string, "escalate": boolean}
"reply" is one short, warm sentence in the patient's own script. Never give medical advice or change a dose.
"escalate" is true for "problem" and for anything urgent; otherwise false.`;

const INTENTS = ['taken', 'not_yet', 'skipped', 'problem', 'unclear'] as const;

function coerceFollowUp(v: any): FollowUpResult {
  if (!v || typeof v !== 'object' || !INTENTS.includes(v.intent)) throw new Error('bad intent');
  return { intent: v.intent, reply: str(v.reply), escalate: v.intent === 'problem' ? true : !!v.escalate };
}

export async function classifyLLM(words: string, dose: Partial<DoseEvent>): Promise<FollowUpResult> {
  const ctx = `Reminder was for: ${dose.medicineName ?? 'a tablet'} (${dose.timing ?? ''}).\nPatient said:\n"""${words}"""`;
  return askJson(CLASSIFY_SYSTEM, ctx, 1000, coerceFollowUp);
}
