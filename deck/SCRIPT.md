# Sollu · Round 2 pitch script

About 3 minutes spoken, plus the live demo. Keys: → / Space next, ← back, 0–8 jump, `n` notes, `f` fullscreen.
Files: `index.html` (self-contained deck), `sollu-deck.pdf`, `sheet.png`. Source in `src/`; rebuild with the
pitch-deck skill: `node ~/.claude/skills/pitch-deck/scripts/export.mjs deck`, then copy `deck/out/deck.pdf` over
`sollu-deck.pdf` and `deck/out/sheet.png` over `sheet.png`.

Phone screenshots in `src/assets/shots/` are captured from the running app (rule parser, Tamil
script, silent headless Chromium).

## 0 · Sollu (done by 0:15)
Hi, we're team Sollu. Sollu means "say it" in Tamil. The doctor says the plan once, the way they already talk,
and the patient takes it home on their phone in the doctor's own voice. It works in Tamil, Hindi and Kannada,
each mixed with English.

## 1 · The plan is said in two minutes (by 0:45)
A CAG audit measured 2.38 minutes per patient in a district hospital OPD. In that time the doctor gives the plan
aloud, mixing Tamil and English. Lakshmi, 68, leaves with one sentence in her head and a slip she can't read. At
home she guesses. Only about a quarter of public-hospital patients understood their discharge instructions, and
only about half of the patients in the public hypertension programme came back on their follow-up date.

## 2 · The doctor talks once (by 1:10)
The doctor presses record once and talks normally. Sollu writes it down as spoken, Tamil in Tamil script and
English in English, with no translation. It fills a plan the doctor fixes by tapping: dose steppers and morning,
afternoon and night pills. It only recognises the ten most common primary-care drugs and their Indian brand names,
so an ordinary Tamil, Hindi or Kannada word never turns into a drug. A near-miss name becomes an amber "did you
mean" card; an out-of-range dose turns red. Send, and the patient gets a chat: the doctor's voice note and a
prescription slip.
(Live demo: pick தமிழ் in the switcher, read the doctor card into the mic; "▶ Play the clip" is the fallback.
Review → Send.)

## 3 · She asks by voice (by 1:35)
At home Lakshmi holds the mic and asks: is the night tablet before food or after? The answer is a four-second
clip of Dr. Priya, cut from the visit recording by word timestamps. No text-to-speech, nothing invented: answers
come only from fields the doctor confirmed. Anything else gets "call the clinic"; red flags get 108. Voice fits
because there is no time to type in a two-minute visit, many patients can't read the slip, and her own doctor's
voice carries the trust.
(Live demo: read the patient question card into the mic, or "▶ Play the clip".)

## 4 · At tablet time, Sollu checks in (by 1:55)
At 9 PM a follow-up agent asks: night tablet time, did you take it? She answers by voice: "tablet சாப்பிட்டேன்…
ஆனா கொஞ்சம் தலை சுத்துது", I took it, but I feel a little dizzy. Sollu logs it as taken, flags the dizziness,
and Dr. Priya sees only that flag, in Lakshmi's own voice, with Call back.
(Live demo: tap » 9 PM under the patient phone, read the reply card, open the doctor's Follow-ups tab.)

## 5 · Who it's for (by 2:15)
About 10 crore Indians have diabetes and more than 30 crore have high blood pressure (ICMR-INDIAB, 2023); many have
both. Their tablets change between visits for years. Elderly and less-literate patients rely on family to read the
slip. The buyer is the small-clinic doctor, who has two minutes a patient and repeats the plan on the phone later.

## 6 · What it depends on (by 2:40)
Speech-to-text is ElevenLabs Scribe v2: code-mixed Tamil, Hindi and Kannada with word timestamps, at $0.22–0.40 an
audio hour, so about one rupee per two-minute visit. That is our estimate. OpenAI gpt-5-mini with structured
outputs parses the plan, constrained to our ten drugs, and our rule checks validate it: well under half a rupee a
visit. Both keys are required; there is no degraded mode. If ElevenLabs goes down, a visit can't start, and since
speech-to-text sits behind one route, OpenAI or Sarvam can replace it with a config change. If OpenAI fails, the
doctor sees "try again", and nothing reaches the patient unconfirmed. The patient only hears the doctor's own
clips, so there is no text-to-speech bill and no TTS risk. The clinical risk is a wrong drug: ten drugs plus brand
names only, an amber card for near-misses, and the doctor confirms every card. Without keys, `docker compose up`
still opens the app and shows "key not set".

## 7 · Launch (by 3:00)
A three-month pilot in ten Tamil Nadu GP and diabetes clinics, about 2,000 patients. Months four to six, Bengaluru
in Kannada; then the Hindi-speaking states. Both languages already work in the app. We reach doctors through
referrals, IMA chapters and diabetes chains; clinics pay, then pharmacy refill partners. The pilot passes if 80%
of patients know their plan on day 3, follow-up return rises 15 points, the doctor confirms a plan in under 30
seconds, and a 5% audit finds zero wrong doses after confirmation. The main risk: a rushed doctor taps Send
without checking. So every card needs a tap, and we audit 5%.

## 8 · Close
Medicine time, in the doctor's voice. Thank you.

## If you're running long
Skip the "why voice" sentence on slide 3 and the OpenAI-parsing sentence on slide 6. Never skip slide 6's "if it is down"
line or slide 7's risk line: they answer two rubric items.

## Likely questions
- **Privacy?** Visit audio goes only to the STT provider on a paid API key; nothing is sent when no key is set.
  For the pilot, the clinic takes the patient's verbal consent before recording.
- **Wispr Flow?** Its API is approval-only today. It would sit behind the same /api/stt route as one more provider.
- **Why only ten drugs?** A small list means ordinary words never become drugs. The list grows with pilot data.

## Numbers and where they come from
- 2.38 min per patient: CAG audit, district hospital OPD.
- ~1 in 4 understood discharge instructions: public-hospital study (Round 1 research).
- ~1 in 2 returned on follow-up date: India's public hypertension programme (Round 1 research).
- 10 crore diabetes, 30+ crore high BP: ICMR-INDIAB, Lancet Diabetes & Endocrinology, 2023 (101 million and
  315 million).
- ≈₹1 a visit (our estimate): 2 min = 1/30 h × $0.40 = $0.013 ≈ ₹1.1 at the top of Scribe v2's range.
- Under ₹0.5 a visit for parsing (our estimate): about 3 gpt-5-mini calls a visit (parse, plus patient-side
  classify/answer), each about 1,500 tokens in and 400 out, at $0.25 / $2 per million tokens ≈ $0.0035 ≈ ₹0.3.
- Scribe Starter ≈ $5/month: provider price page at time of research.
- Pilot targets are goals, not results.
