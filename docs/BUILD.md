# Sollu: Round 2 build spec

This is for the agents building Sollu. Read it fully before touching code.

- **Visual and UX spec:** `docs/design/DESIGN.md` and `docs/design/screens.html`. Open `screens.html` in a browser; it is the pixel target.
- **Variant picks:** D2 = A (the Flow bottom sheet), D3 = A (all cards open), P1 = A (the prescription slip), P3 = A (big tiles). Keep the small day strip in the P4 thank-you message.

## What Sollu is
A doctor in a Tamil Nadu clinic talks to the patient normally, mixing Tamil and English. Sollu turns that talk into a plan the doctor fixes by tapping. The patient receives it as a chat thread in the doctor's own voice. At tablet time a follow-up agent checks in, the patient replies by voice, and any problem is flagged back to the doctor.

## Hard rules (from the hackathon)
- `docker compose up` on port 3000 shows the app, **with no `.env` and no keys**. Any feature that needs a key shows "key not set" and falls back.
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
2. With a key, the audio really is transcribed by ElevenLabs Scribe. Without a key (or above the credit budget) it uses a **cached transcript** for that clip, with the same word timings, so the demo runs identically.
3. Judges can also use their own mic, which is the real path.
4. Clips needed:
   - **doctor wrap-up** (Tamil + English), **patient question**, **patient reply** (taken plus dizzy);
   - optional Kannada.

   The real recordings are in `public/demo/audio/{doctor-wrapup-ta,patient-question-ta,patient-reply-ta}.m4a`, with cached ElevenLabs Scribe transcripts (word timestamps) in `public/demo/transcripts/*.json`.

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
- **STT:**
  - `POST /api/stt?lang=auto|ta|en|kn` with a 16 kHz mono WAV body. Returns `{ text, words: [{ text, start, end }], language, provider }`.
  - Provider order: ElevenLabs Scribe (`scribe_v2`; send `language_code` when not auto; request word timestamps) → OpenAI (if `OPENAI_API_KEY`) → 501 "key not set".
  - The client falls back to browser speech recognition, which has no timestamps.
- **Credit guard:** the server tracks ElevenLabs usage. Above `ELEVENLABS_CREDIT_CAP` (default 20000 of 31164; check with `GET https://api.elevenlabs.io/v1/user/subscription`), it serves only cached transcripts.
- **Agents testing:** at most about 10 real Scribe calls in total, on short clips. Prefer cached transcripts.
- **Clips:** the client cuts the doctor's recording into per-field clips (Web Audio decode → slice by word times → WAV blob URL).
- **Brain:**
  - `POST /api/parse` uses the **rule parser by default**. OpenAI structured output runs only when `BRAIN=openai` is set.
  - It returns the `Plan` plus `sourceSpan` word indexes per field, so clips can be cut.

## Testing rules
- **Test silently.** Before any browser check, mute in the page (`speechSynthesis.speak = () => {}`; `HTMLMediaElement.prototype.play` → a muted play; `AudioContext` destination gain = 0). Never play sound through the speakers.
- Always launch Chromium headless with `--use-mock-keychain --password-store=basic`, so it never triggers a macOS Keychain prompt, and never with the user's own profile.
- Use Playwright/Chromium with `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<wav>` for mic tests.
- `npx tsc --noEmit -p tsconfig.json` must pass. `npx tsx scripts/test-logic.ts` must pass.

## Definition of done (for the morning)
- `docker compose up --build` with no `.env` gives a working two-phone demo: the speaker box drives the doctor flow end to end; send → patient chat → ask → check-in → flag on the doctor's phone.
- Matches `docs/design/screens.html`.
- README:
  - mascot banner;
  - one-command start;
  - "how to demo in 60 seconds";
  - architecture;
  - dependencies, with cost/availability risks and fallbacks.
- A pitch deck of at most 10 slides (PDF) in the app's theme.
- Runs locally with `docker compose up`. There is no public deployment.
