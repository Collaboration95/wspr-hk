// Generate narration with ElevenLabs TTS, only for lines whose text/voice/settings changed.
// Reads VIDEO_DIR/narration.json, writes VIDEO_DIR/vo2/<id>.mp3, keeps a character ledger.
// The key comes from ELEVENLABS_API_KEY or from the file in ENV_FILE; it is never printed.
//   npx tsx scripts/video/tts.ts [--budget 6000]     # ENV_FILE defaults to the main checkout's .env
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NARRATION, VO_DIR, readEnvFile, readJson, writeJson, type Narration } from './common';

function apiKey(): string {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY;
  const k = readEnvFile(['ELEVENLABS_API_KEY']).ELEVENLABS_API_KEY;
  if (k) return k;
  throw new Error('ELEVENLABS_API_KEY not found (set it or ENV_FILE)');
}

const budget = Number(process.argv.includes('--budget') ? process.argv[process.argv.indexOf('--budget') + 1] : 6000);
const n = readJson<Narration>(NARRATION);
fs.mkdirSync(VO_DIR, { recursive: true });
const cacheFile = path.join(VO_DIR, 'cache.json');
const ledgerFile = path.join(VO_DIR, 'ledger.json');
const cache: Record<string, string> = fs.existsSync(cacheFile) ? readJson(cacheFile) : {};
const ledger: { total: number; calls: { id: string; chars: number; at: string }[] } = fs.existsSync(ledgerFile)
  ? readJson(ledgerFile)
  : { total: 0, calls: [] };

const todo = Object.entries(n.lines).filter(([id, text]) => {
  const h = crypto.createHash('sha1').update(JSON.stringify([text, n.voice_id, n.model_id, n.voice_settings])).digest('hex');
  return cache[id] !== h || !fs.existsSync(path.join(VO_DIR, `${id}.mp3`));
});
const need = todo.reduce((a, [, t]) => a + t.length, 0);
console.log(`[tts] ${todo.length} line(s) to generate, ${need} chars; ledger so far ${ledger.total}/${budget}`);
if (ledger.total + need > budget) throw new Error(`[tts] would exceed the ${budget}-char budget`);

const key = apiKey();
for (const [id, text] of todo) {
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${n.voice_id}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
    // No language_code: lines may hold a native-script word (ಕನ್ನಡ) so it is said the native way, not as "Canada".
    body: JSON.stringify({ text, model_id: n.model_id, voice_settings: n.voice_settings }),
  });
  if (!res.ok) throw new Error(`[tts] ${id}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  fs.writeFileSync(path.join(VO_DIR, `${id}.mp3`), Buffer.from(await res.arrayBuffer()));
  cache[id] = crypto.createHash('sha1').update(JSON.stringify([text, n.voice_id, n.model_id, n.voice_settings])).digest('hex');
  ledger.total += text.length;
  ledger.calls.push({ id, chars: text.length, at: new Date().toISOString() });
  writeJson(cacheFile, cache);
  writeJson(ledgerFile, ledger);
  console.log(`[tts] ${id}: ${text.length} chars`);
}
console.log(`[tts] done; ledger ${ledger.total} chars`);
