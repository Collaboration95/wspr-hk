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
cp .env.example .env
# Add both keys to .env: ELEVENLABS_API_KEY and OPENAI_API_KEY
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000).

Sollu needs **both keys**: ElevenLabs Scribe v2 does speech-to-text and OpenAI (`gpt-5-mini` structured outputs) is the brain. There is no offline mode. Without the keys the app still opens on port 3000 and shows both phones, but a banner says **"ElevenLabs key not set · OpenAI key not set"**, and **Start visit**, **Hold to ask**, the check-in mic and **▶ Play the clip** are disabled: it can't record.

---

## Demo in 60 seconds

The page shows two phones side by side (**Patient** on the left, **Doctor** on the right), each with a small **script card** beside it. The doctor's card has one language switcher: **தமிழ் + English**, **हिन्दी + English** or **ಕನ್ನಡ + English**. It sets the patient, the transcription language and the lines to read.

Read the line on the card into your own mic. If you have no mic, or don't speak the language, click **▶ Play the clip** on the card. It plays a recorded clip *and* routes that audio into the app as a virtual microphone (`<audio>` → `MediaElementAudioSourceNode` → `MediaStreamAudioDestinationNode` → the same recorder and `/api/stt` path as a real mic). The clip is transcribed live by ElevenLabs Scribe, exactly like your own voice.

1. **Doctor speaks:** Press **● Start visit**, read the doctor line (or click **▶ Play the clip**), then press **✓**. In Tamil, Dr. Priya talks to Lakshmi (68, BP and sugar). The doctor's phone shows the live waveform while you speak; when you stop, Scribe returns the transcript in the scripts spoken (Tamil in Tamil script, English in English) and OpenAI turns it into the plan. If the brain can't read it, the phone says *"Couldn't read that · try again"* with a retry.
2. **Tap to fix and send:** Medicine cards appear (`Amlodipine 5 mg`, `Metformin 500 mg`, `Sugar test · 1 wk`). Adjust doses, timing pills (`☀ ◐ ☾`) or food rules by tapping (no keyboard ever opens), or hold **Fix** to speak a change. A near-miss drug name shows an amber "did you mean" card; an out-of-range dose shows red. Tap **Send →**.

![Doctor review screen showing tap-to-fix medicine cards beside the patient phone](assets/readme/demo-review.png)

3. **Patient thread:** Lakshmi's phone receives Dr. Priya's voice note (with a `0.75×` slow toggle) and a prescription slip. Each medicine line has a play button cut from the visit recording.
4. **Patient asks by voice:** Hold **கேளுங்க** and read the question from the patient card (or click **▶ Play the clip**). Lakshmi asks: *"night tablet சாப்பாட்டுக்கு முன்னாடியா இல்லை அப்புறமா?"* Sollu replies with the matching card line and a short clip of Dr. Priya's own voice (*"Metformin five hundred night-ல சாப்பிட்டுட்டு அப்புறம்..."*). Off-plan questions return *"Clinic-க்கு call பண்ணுங்க"*; red-flag symptoms return **108**.
5. **9 PM check-in:** Click **» 9 PM** in the clock bar below the patient phone; the patient card switches to the reply line. At 9:00 PM Sollu sends the check-in (*"☾ Night tablet நேரம் · Metformin · சாப்பாட்டுக்கு அப்புறம் · சாப்டீங்களா?"*), plays Dr. Priya's clip, and offers three tap tiles (`✓ சாப்டேன்`, `⏰ அப்புறம்`, `⚠ சரியில்ல`). Lakshmi replies by voice: *"இந்த tablet சாப்பிட்டேன் nightக்கு. ஆனா கொஞ்சம் தலை சுத்துது."* Sollu logs Metformin as taken and flags the dizziness.
6. **Doctor follow-up flag:** Tap **Follow-ups** on the doctor's phone. Only the flag appears (*"கொஞ்சம் தலை சுத்துது" · dizziness*) with Lakshmi's own voice clip and **Call back** / **Seen** buttons.

![Patient 9 PM check-in logging Metformin taken with a dizziness flag shown on the doctor Follow-ups tab](assets/readme/demo-checkin-flag.png)

The same flow runs in **हिन्दी + English** (Sharma ji) and **ಕನ್ನಡ + English** (Manjunath). The Tamil clips are real recordings; the Hindi and Kannada clips were generated with ElevenLabs `eleven_v3` voices and transcribed with Scribe.

---

## How it works

```mermaid
flowchart LR
  Mic["Real mic or ▶ Play the clip (Web Audio virtual mic)"] --> WAV["16 kHz mono WAV"]
  WAV --> Guard["Credit guard & IP rate limit"]
  Guard --> STT["POST /api/stt (ElevenLabs Scribe v2)"]
  STT --> Brain["POST /api/parse · /classify · /answer (OpenAI gpt-5-mini)"]
  Brain --> Check["Rule validation: 10-drug normalise, dedupe, unsaid tests dropped"]
  Check --> Review["Doctor tap-to-fix & confirm"]
  Review --> Clips["Web Audio clip slicer (word timestamps, no TTS)"]
  Review --> Chat["Patient chat & 9 PM check-in"]
  Clips --> Chat
  Chat -- "Symptom flag" --> Flags["Doctor Follow-ups tab"]
  Chat -- "Red flag (deterministic, before OpenAI)" --> Emergency["108 emergency banner"]
```

Both keys are required. Without one, its endpoints answer `503 key not set` and the client disables recording. On a provider error the UI says so (*"Couldn't read that · try again"*, *"Demo budget reached"*); there are no cached transcripts, no browser speech recognition and no offline parser standing in.

- **Config (`GET /api/config`):** `{ stt: 'elevenlabs' | null, llm: 'openai' | null, ready, missing: [...] }`. The client reads it at boot to show the "key not set" banner and to enable or disable recording.
- **Client voice pipeline (`src/client/voice/`):** Captures either `getUserMedia` or the virtual-mic `MediaStream`, publishes live amplitude to the waveforms, resamples to 16 kHz mono WAV, and calls `/api/stt`. The words on screen are always Scribe's.
- **Speech-to-text (`/api/stt?lang=ta|hi|kn|en|auto`):** **ElevenLabs Scribe v2** only, with word timestamps. The language switcher sends `tam`, `hin` or `kan`. No key: `503 key not set`.
- **Credit guard (`src/server/creditGuard.ts`):** Checks ElevenLabs `/v1/user/subscription` at most once per minute. Above `ELEVENLABS_CREDIT_CAP` (default `20000`), `/api/stt` returns `429 demo budget reached` and the app says *"Demo budget reached"*. Also applies an in-memory per-IP limit (`STT_RATE_LIMIT_PER_HOUR`, default `60`).
- **Brain (`/api/parse`, `/api/classify`, `/api/answer`):** OpenAI Structured Outputs (`gpt-5-mini`), with the drug name constrained to the 10 most common primary-care medicines in India (Paracetamol, Amlodipine, Metformin, Telmisartan, Atorvastatin, Pantoprazole, Cetirizine, Azithromycin, Amoxicillin, Glimepiride; Indian brands and Tamil, Hindi and Kannada spellings in `src/shared/drugs.ts`). The shared rule code then validates the model's plan: it fills a field the model left empty, drops tests that were never said, normalises names to the 10 drugs, flags near-misses and out-of-range doses, and merges repeated mentions. No key: `503 key not set`. An OpenAI error or a 25 s timeout: `502`, and the UI offers a retry. Every field keeps inclusive `sourceSpan` word indexes, so its clip can be cut.
- **Confirmed-only answers and red flags (`src/shared/answers.ts`, `src/shared/followup.ts`):** Patient Q&A answers only from doctor-confirmed fields. Unconfirmed, missing, or off-plan topics return *"Clinic-க்கு call பண்ணுங்க"*. Red flags (chest pain / *நெஞ்சு வலி*, breathing trouble / *மூச்சு திணறல்*, fainting / *மயக்கம்*) are caught by a deterministic check that runs before OpenAI and show **108** immediately.
- **No text-to-speech (`src/client/voice/clips.ts`):** Decodes the doctor's visit audio in Web Audio (`decodeAudioData`), slices each medicine or field span by word timestamps, and produces standalone WAV blob URLs. Patients only ever hear their doctor's own recording.

---

## Dependencies

Figures below match the pitch deck (`deck/SCRIPT.md` and `deck/src/slides/06-stack.html`).

| Dependency | Role | Cost | Availability risk | Fallback |
|---|---|---|---|---|
| **ElevenLabs Scribe v2** | Speech-to-text for Tamil / Hindi / Kannada + English code-mix, with word timestamps | $0.22–$0.40 per audio hour (~₹1 per 2-minute visit; Starter plan ~$5/month) | API outage, price change, or credit exhaustion | None: required. `ELEVENLABS_CREDIT_CAP` (default 20000 credits) stops `/api/stt` with `429 demo budget reached` before the plan runs out. Sarvam Saaras (₹0.49/min) and Wispr Flow API (currently approval-only) fit the same `/api/stt` contract. |
| **OpenAI API** (`gpt-5-mini`) | The brain: plan extraction, check-in reply classification, patient answers (structured outputs) | Pay-per-use, a fraction of a cent per visit | Key missing, quota limit, or upstream latency/outage | None: required. An error shows *"Couldn't read that · try again"* with a retry. Red-flag (108) detection never depends on it. |
| **Browser APIs** | `Web Audio API` (virtual mic, level meter, clip slicing), `MediaDevices` (mic) | $0 (runs locally in browser) | Mic permission denied | **▶ Play the clip** runs without mic access; check-in tiles (`✓ சாப்டேன்`, `⏰ அப்புறம்`, `⚠ சரியில்ல`) work without voice input. |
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
│   └── audio/             # Demo clips played by ▶ Play the clip (Tamil recordings; Hindi, Kannada)
├── scripts/
│   ├── fixtures/          # Test fixtures: recorded Scribe transcripts of the demo clips, STT samples
│   ├── test-logic.ts      # Unit and integration suite for parser, Q&A, follow-up, and brain router
│   └── e2e.ts             # Silent Playwright test of the full demo (providers stubbed, no real calls)
├── src/
│   ├── client/
│   │   ├── components/    # Mascot, PhoneFrame, ScriptCards, VoiceBubble, Waveform, bridges
│   │   ├── doctor/        # Today, Listening, Review, Follow-ups screens and visit flow
│   │   ├── patient/       # Chat thread, Rx slip, 9 PM check-in, demo clock
│   │   └── voice/         # Recorder, virtual-mic simulator, WAV resampler, clip slicer, STT client
│   ├── server/
│   │   ├── index.ts       # Express server (/api/health, /api/config, /api/stt, static serving)
│   │   ├── brain.ts       # Brain router (/api/parse, /api/classify, /api/answer)
│   │   ├── creditGuard.ts # ElevenLabs subscription cap and per-IP rate limiter
│   │   └── providers/     # ElevenLabs Scribe adapter
│   └── shared/            # Types, demo scripts, rule parser, 10-drug table, confirm, answers, followup, glossary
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
npm run test:e2e             # Silent headless Playwright run: no-key screen, then the full demo with stubbed providers
```

---

## Environment variables

Copy [`.env.example`](.env.example) to `.env`; any value starting with `your-` counts as unset. The two keys are **required**; the rest have defaults.

| Variable | Default | Purpose |
|---|---|---|
| `ELEVENLABS_API_KEY` | **required** | ElevenLabs Scribe v2 for `/api/stt` |
| `OPENAI_API_KEY` | **required** | The brain: `/api/parse`, `/api/classify`, `/api/answer` |
| `PORT` | `3000` | Server port (`docker-compose.yml` maps `3000:3000`) |
| `ELEVENLABS_STT_MODEL` | `scribe_v2` | ElevenLabs STT model |
| `ELEVENLABS_CREDIT_CAP` | `20000` | Above this many used credits, `/api/stt` returns `429 demo budget reached` |
| `STT_RATE_LIMIT_PER_HOUR` | `60` | Per-IP limit on `/api/stt` |
| `TRUST_PROXY` | `0` | Set to `1` only behind a reverse proxy, so the per-IP limit reads `X-Forwarded-For` |
| `OPENAI_MODEL` | `gpt-5-mini` | Model for `/api/parse`, `/api/classify`, `/api/answer` |

---

## Pitch deck

- PDF deck (9 slides): [`deck/sollu-deck.pdf`](deck/sollu-deck.pdf)
- Interactive HTML deck: [`deck/index.html`](deck/index.html)
- Spoken script and data sources: [`deck/SCRIPT.md`](deck/SCRIPT.md)
