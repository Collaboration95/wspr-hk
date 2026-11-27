// OpenAI over raw fetch (no SDK). STT, TTS and chat JSON.
import type { Lang } from '../../shared/types';
import { DRUG_TERMS, ProviderError, env, fetchOk } from '../env';

const BASE = 'https://api.openai.com/v1';
const auth = (key: string) => ({ Authorization: `Bearer ${key}` });

/** POST /v1/audio/transcriptions. gpt-4o-transcribe, then whisper-1 on failure. */
export async function openaiStt(wav: Buffer, lang: Lang, key: string): Promise<string> {
  const models = [env('OPENAI_STT_MODEL') ?? 'gpt-4o-transcribe', 'whisper-1'];
  let last: unknown;
  for (const model of [...new Set(models)]) {
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav');
    fd.append('model', model);
    // Tamil patient flow: force ta. Doctor Tanglish: leave auto, and hint the style with a prompt.
    if (lang !== 'en') fd.append('language', lang);
    fd.append(
      'prompt',
      `Tamil Nadu doctor/patient, Tanglish (Tamil + English) in Roman script. Drug names: ${DRUG_TERMS.join(', ')}.`,
    );
    try {
      const res = await fetchOk('openai', `${BASE}/audio/transcriptions`, { method: 'POST', headers: auth(key), body: fd });
      const j = (await res.json()) as { text?: string };
      return j.text ?? '';
    } catch (e) {
      last = e;
      console.warn(`[stt] openai ${model}: ${(e as Error).message}`);
    }
  }
  throw last;
}

/** POST /v1/audio/speech → mp3 bytes. */
export async function openaiTts(text: string, lang: Lang, key: string): Promise<Buffer> {
  const res = await fetchOk('openai', `${BASE}/audio/speech`, {
    method: 'POST',
    headers: { ...auth(key), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: env('OPENAI_TTS_MODEL') ?? 'gpt-4o-mini-tts',
      voice: env('OPENAI_TTS_VOICE') ?? 'coral',
      input: text.slice(0, 4096),
      instructions:
        lang === 'ta'
          ? 'Speak slowly and warmly, like a kind Tamil nurse talking to an elderly patient. Pronounce Tamil words with a natural Tamil accent.'
          : 'Speak clearly and calmly with an Indian English accent.',
      response_format: 'mp3',
    }),
  });
  return Buffer.from(await res.arrayBuffer());
}

/** POST /v1/chat/completions with JSON output. Returns the message text. */
export async function openaiChat(system: string, user: string, maxTokens: number, key: string): Promise<string> {
  const base = {
    model: env('OPENAI_MODEL') ?? 'gpt-5-mini',
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    response_format: { type: 'json_object' },
    max_completion_tokens: maxTokens,
  };
  const send = (body: object) =>
    fetchOk(
      'openai',
      `${BASE}/chat/completions`,
      { method: 'POST', headers: { ...auth(key), 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      60_000,
    );
  let res: Response;
  try {
    // Reasoning models: keep it fast. Non-reasoning models reject the param → retry without it.
    res = await send({ ...base, reasoning_effort: 'low' });
  } catch (e) {
    if (e instanceof ProviderError && e.status === 400) res = await send(base);
    else throw e;
  }
  const j = (await res.json()) as { choices?: { message?: { content?: string | null; refusal?: string | null } }[] };
  const msg = j.choices?.[0]?.message;
  if (msg?.refusal) throw new ProviderError('openai', 'refused');
  return msg?.content ?? '';
}
