<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="assets/mascot/banner-static.png" />
    <img src="assets/mascot/banner.gif" alt="Sollu: doctor talks, Sollu extracts the plan, patient receives the doctor's voice and checks in at 9 PM" width="100%" />
  </picture>
</p>

# Sollu (சொல்லு)

A doctor in a Tamil Nadu clinic speaks the treatment plan normally, mixing Tamil and English; Sollu turns that speech into a tap-to-fix prescription, delivers it as a chat in the doctor's own voice (no text-to-speech), and checks in by voice at tablet time.

Built for **India Runs on Voice** (Scaler × Wispr Flow, healthcare theme). *சொல்லு* means "say it" in Tamil.

---

## Quick start

```bash
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000).

Sollu runs out of the box with **no `.env` file and no API keys**. Demo clips use cached ElevenLabs Scribe transcripts with word timestamps, live mic falls back to browser speech recognition, and plan parsing uses the local rule-based parser.

To enable live ElevenLabs Scribe v2 or OpenAI calls:

```bash
cp .env.example .env
# Add your keys to .env (any value starting with "your-" counts as unset)
docker compose up --build
```

---

## Demo in 60 seconds

The page shows two phones side by side (**Patient** on the left, **Doctor** on the right) flanked by two **speaker boxes**.

Clicking **Play the doctor** or **Play the patient** plays a real recorded Tamil + English clip *and* routes that audio into the app as a virtual microphone (`<audio>` → `MediaElementAudioSourceNode` → `MediaStreamAudioDestinationNode` → the same recorder and `/api/stt` path used by a real mic). You can also speak into your own microphone via **Start visit** or **Hold to ask · கேளுங்க**.

1. **Doctor speaks:** Click **Play the doctor** on the right speaker box. Dr. Priya talks to Lakshmi (68, diabetes and BP), mixing Tamil and English. The doctor's phone shows the live waveform and streams the transcript in the scripts spoken (Tamil in Tamil script, English in English), tagging medicines, timing, and food rules.
2. **Tap to fix and send:** Medicine cards appear (`Amlodipine 5 mg`, `Metformin 500 mg`, `Sugar test · 1 wk`). Adjust doses, timing pills (`☀ ◐ ☾`), or food rules by tapping — no keyboard ever opens — or hold **Fix** to speak a change. Unsure drug names show an amber "which one?" card; out-of-range doses highlight red. Tap **Send →**.

![Doctor review screen showing tap-to-fix medicine cards beside the patient phone and speaker boxes](assets/readme/demo-review.png)

3. **Patient thread:** Lakshmi's phone receives Dr. Priya's voice note (with a `0.75×` slow toggle) and a prescription slip. Each medicine line has a play button cut from the visit recording.
4. **Patient asks by voice:** Click **Play the patient** on the left speaker box. Lakshmi asks: *"night tablet சாப்பாட்டுக்கு முன்னாடியா இல்லை அப்புறமா?"* Sollu replies with the matching card line and a short clip of Dr. Priya's own voice (*"Metformin five hundred night-ல சாப்பிட்டுட்டு அப்புறம்..."*). Off-plan questions return *"Clinic-க்கு call பண்ணுங்க"*; red-flag symptoms return **108**.
5. **9 PM check-in:** Click **Play the reply** on the left speaker box (or use **» 9 PM** in the clock bar below the patient phone). At 9:00 PM Sollu sends the check-in (*"☾ Night tablet நேரம் · Metformin · சாப்பாட்டுக்கு அப்புறம் · சாப்டீங்களா?"*), plays Dr. Priya's clip, and offers three tap tiles (`✓ சாப்டேன்`, `⏰ அப்புறம்`, `⚠ சரியில்ல`). Lakshmi replies by voice: *"இந்த tablet சாப்பிட்டேன் nightக்கு. ஆனா கொஞ்சம் தலை சுத்துது."* Sollu logs Metformin as taken and flags the dizziness.
6. **Doctor follow-up flag:** Tap **Follow-ups** on the doctor's phone. Only the flag appears (*"கொஞ்சம் தலை சுத்துது" · dizziness*) with Lakshmi's own voice clip and **Call back** / **Seen** buttons.

![Patient 9 PM check-in logging Metformin taken with a dizziness flag shown on the doctor Follow-ups tab](assets/readme/demo-checkin-flag.png)

To try the secondary Kannada + English flow (Manjunath), switch the language toggle in the header to **ಕನ್ನಡ + English**.

---

## How it works

```mermaid
flowchart LR
  Mic["Real mic or Speaker box (Web Audio virtual mic)"] --> WAV["16 kHz mono WAV"]
  WAV --> STT["POST /api/stt (Scribe v2 -> OpenAI -> 501)"]
  STT --> Guard["Credit guard & IP rate limit"]
  STT -. "501 / 429 fallback" .-> Cache["Cached clip JSON or browser SpeechRecognition"]
  STT --> Brain["POST /api/parse · /classify · /answer (Rules default; BRAIN=openai optional)"]
  Cache --> Brain
  Brain --> Review["Doctor tap-to-fix & confirm"]
  Review --> Clips["Web Audio clip slicer (word timestamps, no TTS)"]
  Review --> Chat["Patient chat & 9 PM check-in"]
  Clips --> Chat
  Chat -- "Symptom flag" --> Flags["Doctor Follow-ups tab"]
  Chat -- "Red flag" --> Emergency["108 emergency banner"]
```

- **Client voice pipeline (`src/client/voice/`):** Captures either `getUserMedia` or the virtual-mic `MediaStream`, publishes live amplitude to the waveforms, resamples to 16 kHz mono WAV, and calls `/api/stt`. If the server returns `501` (no key) or `429` (budget reached), demo clips fall back to `/demo/transcripts/*.json` with real word timings, and live mic falls back to browser `SpeechRecognition`.
- **Speech-to-text (`/api/stt?lang=auto|ta|en|kn`):** Defaults to `tam` (Tamil + English mixed script). Provider order is **ElevenLabs Scribe v2** (with word timestamps) → **OpenAI** (`whisper-1` / `OPENAI_STT_MODEL`) → `501 key not set`.
- **Credit guard (`src/server/creditGuard.ts`):** Checks ElevenLabs `/v1/user/subscription` at most once per minute. Above `ELEVENLABS_CREDIT_CAP` (default `20000`), `/api/stt` returns `429 demo budget reached` so the app stays on cached transcripts. Also applies an in-memory per-IP limit (`STT_RATE_LIMIT_PER_HOUR`, default `60`).
- **Brain (`/api/parse`, `/api/classify`, `/api/answer`):** Uses the local **rule-based parser** (`src/shared/parser.ts`) and bundled 199-medicine list (`src/shared/drugs.ts`) by default, returning inclusive `sourceSpan` word indices for each medicine and field. OpenAI Structured Outputs runs only when both `BRAIN=openai` and `OPENAI_API_KEY` are set, falling back to rules on any error.
- **Confirmed-only answers and red flags (`src/shared/answers.ts`, `src/shared/followup.ts`):** Patient Q&A answers only from doctor-confirmed fields. Unconfirmed, missing, or off-plan topics return *"Clinic-க்கு call பண்ணுங்க"*. Red flags (chest pain / *நெஞ்சு வலி*, breathing trouble / *மூச்சு திணறல்*, fainting / *மயக்கம்*) bypass any LLM and show **108** immediately.
- **No text-to-speech (`src/client/voice/clips.ts`):** Decodes the doctor's visit audio in Web Audio (`decodeAudioData`), slices each medicine or field span by word timestamps, and produces standalone WAV blob URLs. Patients only ever hear their doctor's own recording.

---

## Dependencies

Figures below match the pitch deck (`deck/SCRIPT.md` and `deck/src/slides/06-stack.html`).

| Dependency | Role | Cost | Availability risk | Fallback |
|---|---|---|---|---|
| **ElevenLabs Scribe v2** | Primary STT for Tamil + English code-mix with word timestamps | $0.22–$0.40 per audio hour (~₹1 per 2-minute visit; Starter plan ~$5/month) | API outage, price change, or credit exhaustion | OpenAI STT behind the same `/api/stt` contract; `ELEVENLABS_CREDIT_CAP` cap; cached clip transcripts (demo); browser `SpeechRecognition` (free, no timestamps). Sarvam Saaras (₹0.49/min) and Wispr Flow API (currently approval-only) fit the same interface. |
| **OpenAI API** *(optional)* | Fallback STT (`whisper-1` / `gpt-4o-transcribe`) and optional structured brain (`BRAIN=openai`) | Pay-per-use; $0 when unset (default) | Key missing, quota limit, or upstream latency/outage | Local rule-based parser + 199-medicine list (default, $0, offline); cached transcripts or browser STT. |
| **Browser APIs** | `Web Audio API` (virtual mic, level meter, clip slicing), `MediaDevices` (mic), `SpeechRecognition` (fallback STT) | $0 (runs locally in browser) | Mic permission denied; older browsers without `SpeechRecognition` | Speaker boxes run without mic access; check-in tiles (`✓ சாப்டேன்`, `⏰ அப்புறம்`, `⚠ சரியில்ல`) work without voice input. |
| **Google Fonts** | `EB Garamond`, `Figtree`, `JetBrains Mono`, `Noto Sans Tamil`, `Noto Serif Tamil`, `Noto Sans Kannada` | $0 | Blocked or offline clinic network | OS fallback serif/sans/mono and system Tamil/Kannada fonts; fonts can be self-hosted as local WOFF2 files (as in `deck/index.html`). |

There is **no TTS dependency**: answers and check-in clips are cut directly from the doctor's recording, so there is zero TTS cost and zero TTS outage risk.

---

## Project layout

```text
.
├── assets/
│   ├── mascot/            # Pixel-art mascot generator, sprite sheet, banner.gif, banner-static.png
│   └── readme/            # App screenshots used in this README
├── deck/
│   ├── sollu-deck.pdf     # 9-slide pitch deck (PDF)
│   ├── index.html         # Self-contained HTML deck
│   └── SCRIPT.md          # Spoken pitch script and sources
├── docs/
│   ├── BUILD.md           # Round 2 build spec and contracts
│   └── design/            # Warm Flow design spec (DESIGN.md, screens.html, brand.html)
├── public/demo/
│   ├── audio/             # Real Tamil + English demo recordings (.m4a)
│   └── transcripts/       # Cached Scribe v2 transcripts with word timestamps (.json)
├── scripts/
│   └── test-logic.ts      # Unit and integration suite for parser, Q&A, follow-up, and brain router
├── src/
│   ├── client/
│   │   ├── components/    # Mascot, PhoneFrame, SpeakerBox, VoiceBubble, Waveform, bridges
│   │   ├── doctor/        # Today, Listening, Review, Follow-ups screens and visit flow
│   │   ├── patient/       # Chat thread, Rx slip, 9 PM check-in, demo clock
│   │   └── voice/         # Recorder, virtual-mic simulator, WAV resampler, clip slicer, STT client
│   ├── server/
│   │   ├── index.ts       # Express server (/api/health, /api/config, /api/stt, static serving)
│   │   ├── brain.ts       # Brain router (/api/parse, /api/classify, /api/answer)
│   │   ├── creditGuard.ts # ElevenLabs subscription cap and per-IP rate limiter
│   │   └── providers/     # ElevenLabs Scribe, OpenAI, and fallback LLM adapters
│   └── shared/            # Types, rule parser, 199-drug table, confirm, answers, followup, glossary
├── .env.example
├── Dockerfile
├── docker-compose.yml
└── package.json
```

---

## Scripts

```bash
npm run dev                  # Start Express server (tsx watch) + Vite dev server
npm run build                # Build production client into dist/client
npm start                    # Run production Express server on PORT (default 3000)
npm run typecheck            # Run tsc --noEmit -p tsconfig.json
npx tsx scripts/test-logic.ts # Run brain logic and router assertion suite
```

---

## Environment variables

Every variable below matches [`.env.example`](.env.example). All keys are optional; any value starting with `your-` is treated as unset.

| Variable | Default / placeholder in `.env.example` | Purpose |
|---|---|---|
| `PORT` | `3000` | Port the Express server listens on (`docker-compose.yml` maps `3000:3000`) |
| `WISPR_API_KEY` | `your-wispr-flow-api-key` | Reserved placeholder for Wispr Flow Voice Interface API (approval-only access) |
| `WISPR_API_URL` | `https://platform-api.wisprflow.ai/api/v1/dash/api` | Reserved endpoint override for Wispr Flow API |
| `ELEVENLABS_API_KEY` | `your-elevenlabs-api-key` | Enables primary ElevenLabs Scribe v2 STT on `/api/stt` |
| `ELEVENLABS_STT_MODEL` | `scribe_v2` | ElevenLabs STT model ID |
| `SARVAM_API_KEY` | `your-sarvam-api-key` | Reserved placeholder for Sarvam Saaras STT |
| `SARVAM_STT_MODEL` | `saaras:v4` | Reserved Sarvam STT model |
| `SARVAM_STT_MODE` | `codemix` | Reserved Sarvam STT mode (`transcribe \| codemix \| translit \| translate \| verbatim`) |
| `SARVAM_TTS_MODEL` | `bulbul:v3` | Unused in Round 2 (no TTS) |
| `SARVAM_TTS_SPEAKER` | `your-sarvam-speaker` | Unused in Round 2 (no TTS) |
| `ELEVENLABS_VOICE_ID` | `JBFqnCBsd6RMkjVDRZzb` | Unused in Round 2 (no TTS) |
| `ELEVENLABS_TTS_MODEL` | `eleven_multilingual_v2` | Unused in Round 2 (no TTS) |
| `ELEVENLABS_TTS` | `on` | Unused in Round 2 (no TTS) |
| `OPENAI_API_KEY` | `your-openai-api-key` | Enables fallback STT on `/api/stt` and optional OpenAI brain when `BRAIN=openai` |
| `OPENAI_MODEL` | `gpt-5-mini` | OpenAI model for optional `/api/parse`, `/api/classify`, and `/api/answer` |
| `OPENAI_STT_MODEL` | `gpt-4o-transcribe` | Preferred OpenAI STT model (falls back to `whisper-1`) |
| `OPENAI_TTS_MODEL` | `gpt-4o-mini-tts` | Unused in Round 2 (no TTS) |
| `OPENAI_TTS_VOICE` | `coral` | Unused in Round 2 (no TTS) |
| `ANTHROPIC_API_KEY` | `your-anthropic-api-key` | Fallback LLM adapter key (unused when `src/server/brain.ts` router is mounted) |
| `ANTHROPIC_MODEL` | `claude-sonnet-5-5` | Fallback Anthropic model name |

Additional optional server runtime controls read by the server if set in the environment: `BRAIN=openai` (opt into OpenAI Structured Outputs instead of the default rule parser), `ELEVENLABS_CREDIT_CAP` (default `20000`), and `STT_RATE_LIMIT_PER_HOUR` (default `60`).

---

## Pitch deck

- PDF deck (9 slides): [`deck/sollu-deck.pdf`](deck/sollu-deck.pdf)
- Interactive HTML deck: [`deck/index.html`](deck/index.html)
- Spoken script and data sources: [`deck/SCRIPT.md`](deck/SCRIPT.md)
