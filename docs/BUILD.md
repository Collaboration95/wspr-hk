# Sollu: Round 2 build spec

This is for the agents building Sollu. Read it fully before touching code.

- **Visual and UX spec:** `docs/design/DESIGN.md` and `docs/design/screens.html`. Open `screens.html` in a browser; it is the pixel target.
- **Variant picks:** D2 = A (the Flow bottom sheet), D3 = A (all cards open), P1 = A (the prescription slip), P3 = A (big tiles). Keep the small day strip in the P4 thank-you message.

## What Sollu is
A doctor in a Tamil Nadu clinic talks to the patient normally, mixing Tamil and English. Sollu turns that talk into a plan the doctor fixes by tapping. The patient receives it as a chat thread in the doctor's own voice. At tablet time a follow-up agent checks in, the patient replies by voice, and any problem is flagged back to the doctor.

## Hard rules (from the hackathon)
- `docker compose up` on port 3000 shows the app, **with no `.env` and no keys**. Any feature that needs a key shows "key not set" and is disabled. Both keys (ElevenLabs, OpenAI) are required for the demo itself; there is no degraded mode.
- `.env.example` lists every environment variable with placeholders. Never commit real keys.
- The app is voice-first: end users give input by voice.

## Product rules
1. **No text-to-speech, anywhere.** Patients hear only the doctor's recorded voice or clips of it, cut using word timestamps. Sollu's own prompts are text plus a doctor clip.
2. **Script as spoken.** Tamil words in Tamil script, English in English. Never romanise. Focus on Tamil + English; keep Kannada working but secondary.
3. **The keyboard never appears.** No text inputs in the main flows (a hidden dev fallback is fine).
4. **Answers come only from confirmed fields and doctor clips.** Anything else gets "Clinic-க்கு call பண்ணுங்க"; red flags get 108.
5. **No chatty headline copy** (no "Did Sollu get it right?", no "Good morning…"). Context comes from real app chrome: nav headers, tab bars, section labels.

## The demo: how a judge uses it
Judges don't speak Tamil and aren't doctors. So next to each phone there is a **speaker box** ("Play the doctor" / "Play the patient").

1. A judge clicks it. It **plays a real recorded clip out loud**, *and* the same audio goes **straight into the app's voice pipeline** through a "virtual mic" (Web Audio: `<audio>` → `MediaElementSource` → `MediaStreamDestination` → the same recorder/STT path as the real mic). The app reacts exactly as if the doctor were speaking: live waveform, streaming transcript, cards appearing.
2. The audio really is transcribed by ElevenLabs Scribe, every time. The waveform moves while the clip plays; the words appear when Scribe returns. Without the keys the button is disabled ("key not set"); above the credit budget the app says "Demo budget reached". There are no cached transcripts in the app.
3. Judges can also use their own mic, which is the real path.
4. Clips needed:
   - **doctor wrap-up** (Tamil + English), **patient question**, **patient reply** (taken plus dizzy);
   - optional Kannada.

   The real recordings are in `public/demo/audio/{doctor-wrapup-ta,patient-question-ta,patient-reply-ta}.m4a`. Their recorded Scribe transcripts (word timestamps) are test fixtures only, in `scripts/fixtures/transcripts/*.json`: `scripts/e2e.ts` serves them from a stubbed `/api/stt`, and `scripts/test-logic.ts` parses them.

## Stack and layout
- React 18 + Vite + Tailwind 3 + zustand (client); Express (server, run with `tsx`); all TypeScript. A single container.
- `src/shared/types.ts` and `src/client/store.ts` are the shared contract. Only the foundation/lead changes them.
- **Ownership** (one owner per area; don't edit outside yours, and write contract requests into your final report):

  | Area | Files |
  |---|---|
  | Foundation / UI shell | `src/client/App.tsx`, `src/client/components/**`, tokens (`tailwind.config.js`, `src/client/index.css`), `src/client/store.ts`, `src/shared/types.ts` |
  | Doctor phone | `src/client/doctor/**` |
  | Patient phone + follow-up agent | `src/client/patient/**` |
  | Voice pipeline | `src/client/voice/**`, `src/server/**` |
  | Brain / logic | `src/shared/{drugs,parser,confirm,answers,followup,glossary,samples}.ts`, `scripts/test-logic.ts` |
  | Demo assets | `public/demo/**` |
    | README / brand assets | `README.md`, `assets/**` |

## Voice pipeline contract
- **Config:** `GET /api/config` → `{ stt: 'elevenlabs' | null, llm: 'openai' | null, ready, missing: ['ELEVENLABS_API_KEY', 'OPENAI_API_KEY'] }`. The client reads it at boot: `ready: false` shows the banner ("ElevenLabs key not set · OpenAI key not set. Add them to .env (see .env.example) and restart.") and disables Start visit, Hold to ask, the check-in mic and ▶ Play the clip, each labelled "key not set". It never calls out.
- **STT:**
  - `POST /api/stt?lang=auto|ta|en|kn` with a 16 kHz mono WAV body. Returns `{ text, words: [{ text, start, end }], language, provider: 'elevenlabs' }`.
  - ElevenLabs Scribe only (`scribe_v2`; send `language_code` when not auto; request word timestamps). No key → `503 { error: 'key not set', missing: ['ELEVENLABS_API_KEY'] }`.
  - No client fallback: no browser speech recognition, no cached transcripts. A failure ends the turn with a short line ("ElevenLabs key not set", "Demo budget reached", "Couldn't hear that · try again").
- **Credit guard:** the server tracks ElevenLabs usage. Above `ELEVENLABS_CREDIT_CAP` (default 20000 of 31164; check with `GET https://api.elevenlabs.io/v1/user/subscription`), `/api/stt` returns `429 demo budget reached` and the UI says so.
- **Agents testing:** no real Scribe or OpenAI calls in tests. `scripts/e2e.ts` runs the server with dummy keys and stubs `/api/stt`, `/api/parse`, `/api/classify` and `/api/answer` with Playwright route interception.
- **Clips:** the client cuts the doctor's recording into per-field clips (Web Audio decode → slice by word times → WAV blob URL).
- **Brain:**
  - `POST /api/parse`, `/api/classify`, `/api/answer` use **OpenAI structured outputs only** (`OPENAI_MODEL`, default `gpt-5-mini`). No key → `503 { error: 'key not set', missing: ['OPENAI_API_KEY'] }`. An OpenAI error or 25 s timeout → `502 { error: "couldn't read that" }`; the UI shows "Couldn't read that · try again" with ↻. There is no rule-based stand-in on the server or the client.
  - The shared rule code still validates the model's output (fills fields the model left empty on a drug it found, drops tests that were never said, normalises to the 10 drugs, dedupes). That is validation, not a fallback.
  - Red-flag / 108 detection is deterministic and runs before OpenAI in `/api/classify` and `/api/answer` (and in the client before `/api/answer`), so an emergency never waits on the model.
  - `/api/parse` returns the `Plan` plus `sourceSpan` word indexes per field, so clips can be cut.

## Testing rules
- **Test silently.** Before any browser check, mute in the page (`speechSynthesis.speak = () => {}`; `HTMLMediaElement.prototype.play` → a muted play; `AudioContext` destination gain = 0). Never play sound through the speakers.
- Always launch Chromium headless with `--use-mock-keychain --password-store=basic`, so it never triggers a macOS Keychain prompt, and never with the user's own profile.
- Use Playwright/Chromium with `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<wav>` for mic tests.
- `npx tsc --noEmit -p tsconfig.json` must pass. `npx tsx scripts/test-logic.ts` (key-free) and `npm run test:e2e` (stubbed providers) must pass.

## Definition of done (for the morning)
- `docker compose up --build` with both keys in `.env` gives a working two-phone demo: the speaker box drives the doctor flow end to end; send → patient chat → ask → check-in → flag on the doctor's phone. With no `.env` it opens on port 3000 and shows "key not set".
- Matches `docs/design/screens.html`.
- README:
  - mascot banner;
  - one-command start;
  - "how to demo in 60 seconds";
  - architecture;
  - dependencies, with cost/availability risks and fallbacks.
- A pitch deck of at most 10 slides (PDF) in the app's theme.
- Runs locally with `docker compose up`. There is no public deployment.
