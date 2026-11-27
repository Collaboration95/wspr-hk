# Sollu · Round 2 pitch script

About 3 minutes spoken, plus the live demo. Keys: → / Space next, ← back, 0–8 jump, `n` notes, `f` fullscreen.
Files: `index.html` (self-contained deck), `sollu-deck.pdf`, `sheet.png`. Source in `src/`; rebuild with the
pitch-deck skill: `node ~/.claude/skills/pitch-deck/scripts/export.mjs deck`.

## 0 · Sollu (done by 0:15)
Hi, we're team Sollu. Sollu means "say it" in Tamil. It's a voice prescription assistant for Indian clinics: the
doctor speaks the plan once, and the patient takes it home in the doctor's own voice.

## 1 · The plan is said in two minutes (by 0:45)
A CAG audit measured 2.38 minutes per patient in a district hospital OPD. In that time the doctor gives the plan
aloud, mixing Tamil and English. Lakshmi, 68, leaves with one sentence in her head and a slip she can't read. At
home she guesses. Only about a quarter of public-hospital patients understood their discharge instructions, and
only about half of the patients in the public hypertension programme came back on their follow-up date.

## 2 · The doctor talks once (by 1:10)
The doctor presses record once and talks normally. Sollu writes it down as spoken, Tamil in Tamil script and
English in English, with no translation. It fills a plan the doctor fixes by tapping: dose steppers, morning,
afternoon and night pills. An unsure drug name becomes an amber "which one?" card. Send, and the patient gets a
chat: the doctor's voice note and a prescription slip.
(Live demo: Start visit → speak the plan → review → Send.)

## 3 · She asks by voice (by 1:35)
At home Lakshmi holds the mic and asks: before food or after? The answer is a four-second clip of Dr. Priya,
cut from the visit recording by word timestamps. No text-to-speech, nothing invented. Off-plan questions get
"call the clinic"; red flags get 108. Voice fits because the doctor already speaks the plan, many patients can't
read the slip, and her own doctor's words carry the meaning and the trust.

## 4 · At tablet time, Sollu checks in (by 1:55)
At 9 PM a follow-up agent asks: night tablet time, did you take it? She answers by voice: "I took it, but I feel
a little dizzy." Sollu logs it as taken, flags the dizziness, and Dr. Priya sees only that flag, in Lakshmi's own
voice.
(Live demo: fast-forward to 9 PM, answer by voice, open the doctor's Follow-ups tab.)

## 5 · Who it's for (by 2:15)
About 10 crore Indians have diabetes and more than 30 crore have high blood pressure (ICMR-INDIAB, 2023). They
come back for a new plan every month. Elderly and less-literate patients rely on family to read the slip. Our
second user is the small-clinic doctor who repeats instructions on the phone.

## 6 · What it depends on (by 2:40)
Speech-to-text is ElevenLabs Scribe v2: Tamil-English code-mix with word timestamps, at $0.22–0.40 an audio
hour, so about one rupee per two-minute visit. OpenAI, Sarvam Saaras and the browser's free recogniser sit
behind the same /api/stt interface. If one gets costly or goes down, we switch. The brain is a local rule parser
with a 150-medicine list, so it costs nothing; an LLM is optional. And because answers are the doctor's own clips,
there is no TTS bill and no TTS risk. Wispr Flow's API is approval-only; we'll add it as a provider.

## 7 · Launch (by 3:00)
A three-month pilot in ten Tamil Nadu GP and diabetes clinics, about 2,000 patients, then Kannada in Bengaluru,
then the Hinglish states. We reach doctors through referrals, IMA chapters and diabetes chains; clinics and
pharmacy refill partners pay. The honest risk: a rushed doctor taps Send without checking. So every card must be
confirmed, and we audit 5%.

## 8 · Close
Medicine time, in the doctor's voice. Thank you.

## If you're running long
Skip the "why voice" sentence on slide 3 and the fallbacks list on slide 6. Never skip slide 6's switch line or
slide 7's risk line: they answer two rubric items.

## Numbers and where they come from
- 2.38 min per patient: CAG audit, district hospital OPD.
- ~1 in 4 understood discharge instructions: public-hospital study (Round 1 research).
- ~1 in 2 returned on follow-up date: India's public hypertension programme (Round 1 research).
- 10 crore diabetes, 30+ crore high BP: ICMR-INDIAB, 2023.
- ₹1 a visit: 2 min = 1/30 h × $0.40 = $0.013 ≈ ₹1.1 at the top of Scribe v2's range.
- Sarvam Saaras ₹0.49/min; Scribe Starter ≈ $5/month: provider price pages at time of research.
- Pilot targets are goals, not results.
