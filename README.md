<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="assets/mascot/banner-static.png" />
    <img src="assets/mascot/banner.gif" alt="Sollu: the doctor talks, Sollu makes the plan, the patient hears the doctor's own voice and checks in at 9 PM" width="100%" />
  </picture>
</p>

# Sollu (सोल्लु · சொல்லு)

**Our entry for Build for Bharat by Wispr Flow × Scaler** (*India Runs on Voice*, healthcare).

**Live:** https://sollu.18-139-127-128.sslip.io/ (desktop Chrome; allow the mic, or click ▶ Play the clip)

**Slides:** [PDF](deck/sollu-deck.pdf) · [HTML](https://htmlpreview.github.io/?https://github.com/Collaboration95/wspr-hk/blob/main/deck/index.html)

In an Indian clinic the doctor explains the prescription out loud in a two-minute visit, in Hindi or Tamil mixed with English: *"Amlodipine five सुबह एक, Metformin five hundred रात को खाने के बाद…"*. The patient goes home with a slip they often can't read, and guesses.

With Sollu the doctor just talks. Sollu turns the speech into a plan the doctor checks with a few taps. The patient gets it as a chat in the **doctor's own voice**, asks questions by voice, and gets a voice check-in at tablet time. A problem like dizziness is flagged to the doctor. *Sollu* means "say it" in Tamil.

---

## Quick start

```bash
cp .env.example .env
# Add both keys to .env: ELEVENLABS_API_KEY and OPENAI_API_KEY
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000).

Sollu needs **both keys**: ElevenLabs Scribe v2 does the speech-to-text and OpenAI (`gpt-5-mini`) makes the plan. Without them the app still opens and shows both phones, with a **"key not set"** banner, and recording is disabled.

---

## Demo in 60 seconds

The page shows two phones: **Patient** on the left, **Doctor** on the right. A script card beside each holds the line to say, and the doctor's card switches between **हिन्दी + English** (default, Sharma ji, 62) and **தமிழ் + English** (Lakshmi, 68).

Read the line into your mic, or click **▶ Play the clip**: it plays a recorded clip into the app as a virtual microphone, and ElevenLabs Scribe transcribes it live like a real voice.

1. **Doctor speaks:** press **● Start visit**, say the line, press **✓**. Scribe returns the transcript in the scripts spoken, and OpenAI turns it into the plan.
2. **Tap to fix and send:** medicine cards appear (`Amlodipine 5 mg`, `Metformin 500 mg`, `Sugar test · 1 wk`). Change dose, timing (`☀ ◐ ☾`) or food by tapping; no keyboard. Tap **Send →**.

![Doctor review screen with tap-to-fix medicine cards](assets/readme/demo-review.png)

3. **Patient chat:** the patient gets the doctor's voice note and a prescription slip. Each line plays the doctor's own words, cut from the visit.
4. **Patient asks by voice:** hold **पूछिए** and ask *"Night वाली tablet खाने से पहले या बाद में?"*. Sollu answers from the confirmed plan with a clip of the doctor saying it. Off-plan questions get "call the clinic"; red-flag symptoms get **108**.
5. **9 PM check-in:** click **» 9 PM**. Sollu asks if the night tablet was taken; the patient replies by voice: *"Tablet रात को ले ली, पर थोड़ा चक्कर आ रहा है।"* The dose is logged as taken.
6. **Doctor's follow-ups:** only the problem reaches the doctor (*dizziness*), in the patient's own voice, with **Call back** / **Seen**.

![9 PM check-in on the patient phone and the dizziness flag on the doctor's Follow-ups tab](assets/readme/demo-checkin-flag.png)

---

## How it works

```mermaid
flowchart LR
  Mic["Mic or ▶ Play the clip"] --> STT["/api/stt · ElevenLabs Scribe v2 (word timestamps)"]
  STT --> Brain["/api/parse · /classify · /answer · OpenAI gpt-5-mini"]
  Brain --> Check["Rule checks: 10 common drugs, dedupe, unsaid tests dropped"]
  Check --> Review["Doctor taps to fix and confirms"]
  Review --> Chat["Patient chat: clips cut from the doctor's voice"]
  Chat -- "Symptom" --> Flags["Doctor Follow-ups"]
  Chat -- "Red flag (checked before OpenAI)" --> Emergency["108"]
```

- **No text-to-speech:** every answer and reminder is a clip of the doctor's own recording, cut by word timestamps.
- **Answers only from the confirmed plan:** anything else is sent back to the clinic.
- **10 common medicines:** the plan is limited to the 10 most prescribed primary-care drugs in India, with Indian brand names and Hindi and Tamil spellings, so everyday words never turn into drugs.
- **Budget guard:** `/api/stt` stops at `ELEVENLABS_CREDIT_CAP` and limits calls per IP.

---

## Dependencies

| Dependency | Role | Cost | Risk and plan |
|---|---|---|---|
| **ElevenLabs Scribe v2** | Speech-to-text for Hindi / Tamil + English, with word timestamps | About ₹1 per 2-minute visit | Outage or price change: the `/api/stt` contract fits any STT provider with word timestamps. |
| **OpenAI** (`gpt-5-mini`) | Plan, check-in replies, patient answers | A fraction of a rupee per visit | Outage: the app says "try again"; the 108 red-flag check never depends on it. |
| **Browser** (Web Audio, mic) | Recording, clip cutting | Free | No mic: ▶ Play the clip and tap tiles still work. |

---

## Environment variables

Copy [`.env.example`](.env.example) to `.env`. Values starting with `your-` count as unset.

| Variable | Default | Purpose |
|---|---|---|
| `ELEVENLABS_API_KEY` | **required** | Speech-to-text |
| `OPENAI_API_KEY` | **required** | Plan, replies, answers |
| `PORT` | `3000` | Server port |
| `ELEVENLABS_CREDIT_CAP` | `20000` | `/api/stt` stops above this many credits |
| `STT_RATE_LIMIT_PER_HOUR` | `60` | Per-IP limit on `/api/stt` |
| `OPENAI_MODEL` | `gpt-5-mini` | Model for the plan |

## Scripts

```bash
npm run dev                    # Express + Vite dev server
npm run build && npm start     # Production build on PORT
npx tsx scripts/test-logic.ts  # Logic tests
npm run test:e2e               # Silent Playwright run with stubbed providers
```
