// Regenerate real ElevenLabs Scribe STT fixtures from TTS-synthesized audio (eleven_v3 → scribe_v2).
// Usage: ELEVENLABS_API_KEY=... npx tsx scripts/voice-fixtures.ts [--dry-run] [fixtureId...]
// Capped at MAX_CHARS_PER_RUN (~3000 chars) to protect ElevenLabs credits; prints credits used.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ExpectedMedicine {
  name: string;
  strength?: string;
  times?: Array<'morning' | 'afternoon' | 'night'>;
  food?: 'before' | 'after' | 'any';
  days?: number;
}

export interface VoiceFixtureExpected {
  medicines: ExpectedMedicine[];
  days?: number;
  tests?: string[];
  followUpDays?: number;
}

export interface VoiceFixtureSpec {
  id: string;
  lang: 'ta' | 'hi' | 'kn';
  voiceId: string;
  script: string;
  expected: VoiceFixtureExpected;
}

const MAX_CHARS_PER_RUN = 3000;

const LANG_CODES: Record<VoiceFixtureSpec['lang'], { tts: string; stt: string }> = {
  ta: { tts: 'ta', stt: 'tam' },
  hi: { tts: 'hi', stt: 'hin' },
  kn: { tts: 'kn', stt: 'kan' },
};

// Voice IDs, scripts, and expected outputs copied from scripts/fixtures/stt/*.json
export const VOICE_FIXTURES: VoiceFixtureSpec[] = [
  {
    id: 'kn-hero',
    lang: 'kn',
    voiceId: 'imphBib61OiJ8r9IfSGe',
    script:
      'ಬೆಳಿಗ್ಗೆ Amlodipine five ಒಂದು, ರಾತ್ರಿ Metformin five hundred ಊಟದ ನಂತರ, ಒಂದು ತಿಂಗಳು. Sugar test next week, ಒಂದು ವಾರ ಬಿಟ್ಟು ಬನ್ನಿ.',
    expected: {
      medicines: [
        { name: 'Amlodipine', strength: '5', times: ['morning'] },
        { name: 'Metformin', strength: '500', times: ['night'], food: 'after' },
      ],
      days: 30,
    },
  },
  {
    id: 'ta-chitchat',
    lang: 'ta',
    voiceId: 'gCr8TeSJgJaeaIoV4RWH',
    script:
      'எப்படி இருக்கீங்க? தூக்கம் சரியா வருதா? நடக்கறீங்களா தினமும்? சரி, பயப்படாதீங்க, எல்லாம் சரியா இருக்கு.',
    expected: {
      medicines: [],
    },
  },
  {
    id: 'ta-fever',
    lang: 'ta',
    voiceId: 'gCr8TeSJgJaeaIoV4RWH',
    script:
      'காய்ச்சல் இருந்தா Paracetamol six fifty மூணு வேளை, மூணு நாள். Cetirizine ten ராத்திரி ஒண்ணு, அஞ்சு நாள். தண்ணி நிறைய குடிங்க.',
    expected: {
      medicines: [
        { name: 'Paracetamol', strength: '650', times: ['morning', 'afternoon', 'night'], days: 3 },
        { name: 'Cetirizine', strength: '10', times: ['night'], days: 5 },
      ],
    },
  },
  {
    id: 'ta-fillers',
    lang: 'ta',
    voiceId: 'gCr8TeSJgJaeaIoV4RWH',
    script:
      'நீங்க இந்த BP tablet Amlodipine five காலையில ஒண்ணு போடுங்க. பாருங்க, Metformin five hundred ராத்திரி சாப்பாட்டுக்கு அப்புறம் ஒண்ணு. ஒரு மாசம் எடுத்துக்கோங்க.',
    expected: {
      medicines: [
        { name: 'Amlodipine', strength: '5', times: ['morning'] },
        { name: 'Metformin', strength: '500', times: ['night'], food: 'after' },
      ],
      days: 30,
    },
  },
  {
    id: 'ta-statin',
    lang: 'ta',
    voiceId: 'gqFUMFHCD2nbbcYVtPGB',
    script:
      'சரிங்க, Atorvastatin twenty ராத்திரி ஒண்ணு. Pantoprazole forty காலையில வெறும் வயித்துல. Lipid test next week பண்ணிட்டு வாங்க.',
    expected: {
      medicines: [
        { name: 'Atorvastatin', strength: '20', times: ['night'] },
        { name: 'Pantoprazole', strength: '40', times: ['morning'], food: 'before' },
      ],
      tests: ['lipid'],
    },
  },
  {
    id: 'ta-sugar-two',
    lang: 'ta',
    voiceId: 'gqFUMFHCD2nbbcYVtPGB',
    script:
      'நான் பார்த்தேன், உங்க sugar கொஞ்சம் அதிகமா இருக்கு. Glimepiride one mg காலையில சாப்பாட்டுக்கு முன்னாடி. Metformin five hundred ரெண்டு வேளை, காலையிலும் ராத்திரியிலும் சாப்பாட்டுக்கு அப்புறம். ரெண்டு வாரம் கழிச்சு வாங்க.',
    expected: {
      medicines: [
        { name: 'Glimepiride', strength: '1', times: ['morning'], food: 'before' },
        { name: 'Metformin', strength: '500', times: ['morning', 'night'], food: 'after' },
      ],
      followUpDays: 14,
    },
  },
];

interface SubscriptionInfo {
  character_count?: number;
  character_limit?: number;
}

interface ScribeWordRaw {
  text?: string;
  start?: number;
  end?: number;
  type?: string;
}

interface ScribeResponse {
  text?: string;
  words?: ScribeWordRaw[];
}

async function getCredits(apiKey: string): Promise<{ used: number; limit: number } | null> {
  try {
    const res = await fetch('https://api.elevenlabs.io/v1/user/subscription', {
      headers: { 'xi-api-key': apiKey },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as SubscriptionInfo;
    if (typeof j.character_count === 'number' && typeof j.character_limit === 'number') {
      return { used: j.character_count, limit: j.character_limit };
    }
  } catch {
    /* ignore */
  }
  return null;
}

async function synthesizeTts(spec: VoiceFixtureSpec, apiKey: string): Promise<Buffer> {
  const { tts } = LANG_CODES[spec.lang];
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(spec.voiceId)}`, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'audio/mpeg',
    },
    body: JSON.stringify({
      text: spec.script,
      model_id: 'eleven_v3',
      language_code: tts,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    throw new Error(`TTS failed for ${spec.id}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function transcribeScribe(
  audio: Buffer,
  spec: VoiceFixtureSpec,
  apiKey: string,
): Promise<{ text: string; words: Array<{ text: string; start: number; end: number }> }> {
  const { stt } = LANG_CODES[spec.lang];
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/mpeg' }), `${spec.id}.mp3`);
  fd.append('model_id', 'scribe_v2');
  fd.append('timestamps_granularity', 'word');
  fd.append('language_code', stt);

  const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
    method: 'POST',
    headers: { 'xi-api-key': apiKey },
    body: fd,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    throw new Error(`Scribe failed for ${spec.id}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  }

  const j = (await res.json()) as ScribeResponse;
  const words = (Array.isArray(j.words) ? j.words : [])
    .filter((w) => w.type === 'word' && typeof w.text === 'string' && w.text.trim().length > 0)
    .map((w) => ({
      text: w.text!.trim(),
      start: typeof w.start === 'number' && Number.isFinite(w.start) ? w.start : 0,
      end: typeof w.end === 'number' && Number.isFinite(w.end) ? w.end : 0,
    }));

  return { text: (j.text ?? '').trim(), words };
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const filterIds = args.filter((a) => !a.startsWith('--'));

  const selected =
    filterIds.length > 0 ? VOICE_FIXTURES.filter((f) => filterIds.includes(f.id)) : VOICE_FIXTURES;

  if (selected.length === 0) {
    console.error(`No matching fixtures for: ${filterIds.join(', ')}`);
    process.exit(1);
  }

  const totalChars = selected.reduce((sum, f) => sum + f.script.length, 0);
  if (totalChars > MAX_CHARS_PER_RUN) {
    console.error(
      `Refusing to run: ${totalChars} characters exceeds cap of ${MAX_CHARS_PER_RUN} characters per run.`,
    );
    process.exit(1);
  }

  console.log(`Selected ${selected.length} fixture(s), ${totalChars}/${MAX_CHARS_PER_RUN} script characters.`);
  if (dryRun) {
    for (const f of selected) {
      console.log(`  [dry-run] ${f.id} (${f.lang}, voice=${f.voiceId}, ${f.script.length} chars)`);
    }
    return;
  }

  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey || apiKey.startsWith('your-')) {
    console.error('ELEVENLABS_API_KEY is not set. Set it to regenerate fixtures.');
    process.exit(1);
  }

  const before = await getCredits(apiKey);
  if (before) {
    console.log(`ElevenLabs credits before: ${before.used} / ${before.limit}`);
  }

  const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/stt');
  fs.mkdirSync(outDir, { recursive: true });

  let synthesizedChars = 0;
  for (const spec of selected) {
    console.log(`Generating ${spec.id} (${spec.lang}, ${spec.script.length} chars)...`);
    const audio = await synthesizeTts(spec, apiKey);
    synthesizedChars += spec.script.length;
    const stt = await transcribeScribe(audio, spec, apiKey);

    const out = {
      id: spec.id,
      lang: spec.lang,
      voiceId: spec.voiceId,
      script: spec.script,
      expected: spec.expected,
      text: stt.text,
      words: stt.words,
    };
    const outPath = path.join(outDir, `${spec.id}.json`);
    fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
    console.log(`  wrote ${outPath} (${stt.words.length} words)`);
  }

  const after = await getCredits(apiKey);
  console.log(`Synthesized ${synthesizedChars} script characters.`);
  if (before && after) {
    console.log(`ElevenLabs credits used: ${after.used - before.used} (${before.used} → ${after.used} / ${after.limit})`);
  } else if (after) {
    console.log(`ElevenLabs credits now: ${after.used} / ${after.limit}`);
  }
}

const isMain = (() => {
  try {
    return path.resolve(process.argv[1] ?? '') === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
