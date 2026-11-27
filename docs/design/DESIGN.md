# Sollu design profile (v3, 28 Nov 2026)

The single source of truth for UI. It replaces the v1 dashboard design.
Related files: decisions in the decisions log, inspiration refs in [02-design-inspo.md](02-design-inspo.md), low-fi frames in `wireframes.html`, palette/icon/mascot in `brand.html`.

## 1. Product in one line
The doctor talks to the patient normally. Sollu turns that talk into a tap-to-fix plan, and the patient gets it as a chat in the doctor's own voice. A check-in agent then follows up at tablet time, and the patient replies by voice.

## 2. The demo page
- One normal web page with two phone frames side by side, labelled **Patient** (left) and **Doctor** (right).
- Header: the Sollu mark, a language picker (Auto · தமிழ் + English · ಕನ್ನಡ + English), and Reset.
- Both phones share live state: what the doctor sends lands in the patient's chat instantly.
- The demo controls (fast-forward to 9 PM / Day 2 / Day 3) sit in a small toolbar under the patient phone.

## 3. Principles
1. **Voice first, tap second, keyboard never.** No text field ever opens a keyboard.
2. **The doctor's own words.** Text appears in the script it was spoken in (Tamil in Tamil, Kannada in Kannada, English in English). Never romanise, and never translate the doctor's words.
3. **No synthetic voice.** Patients hear only the doctor's recording or a clip of it, cut by word timestamps. Prompts are text plus the clip.
4. **Nothing invented.** Answers and reminders come only from confirmed fields and the doctor's clips. Anything else gets "call the clinic", and red flags get 108.
5. **Warm, calm, nonchalant.** A Flow-like confidence and a little brutalism, softened with warmth: paper, marigold, a friendly mascot.

## 4. Visual system: "Warm Flow"
| Token | Hex | Use |
|---|---|---|
| `cream` | `#FFF6E5` | page and app background |
| `paper` | `#FFFDF8` | cards, bubbles |
| `ink` | `#211A16` | text, primary buttons (warm black) |
| `muted` | `#8C8073` | secondary text, timestamps |
| `line` | `#EADFCC` | borders, dividers |
| `marigold` | `#F4A62A` | brand accent, mascot, highlights, the "taken" streak |
| `marigold-soft` | `#FCE7BF` | patient's own bubbles, selected chips |
| `terracotta` | `#E2603A` | the italic-word underline swash, alerts, amber/red states |
| `voice` | `#EEDCFF` | anything heard by Sollu (tags, live waveform, transcripts) |
| `voice-ink` | `#6E4A9E` | text on voice, the scrub dot |
| `leaf` | `#1F6B54` | success, confirmed, taken ✓ |
| `chat-bg` | `#F5ECDD` | the patient's chat wallpaper (with a faint kolam dot grid) |

- **Type:**
  - **EB Garamond** for display headlines, with one italic word underlined by a terracotta swash ("Just talk to your patient. *Sollu takes the note.*").
  - **Figtree** for UI and body text.
  - **JetBrains Mono** for doses, timers and timestamps.
  - Script fallbacks: Noto Serif Tamil (display), Noto Sans Tamil, Noto Sans Kannada.
- **Shape:**
  - Large radii: 24–28 px for sheets, 16 px for cards. Pills everywhere.
  - Thin 1.5 px ink borders on interactive chips: the soft brutalism.
  - No drop shadows, except a single soft one on the bottom sheet.
- **Motion:**
  - Waveform bars breathe while listening and flatten to dots while processing.
  - Cards slide in as the brain extracts them, and tags fade lavender to paper once a field is confirmed.
  - A soft "drop" sound (optional) on send.

## 5. Doctor phone (Sollu app)
| # | Screen | Key interactions |
|---|---|---|
| D1 | **Today** | List of today's patients (name, age, conditions, language flag). Headline in serif. One black pill: **● Start visit**, with a consent line below it. |
| D2 | **Listening** | A Wispr-style **bottom sheet**: × (discard) on the left, black ✓ (end) on the right, a dotted live waveform, "Listening · தமிழ் + English", and a 🌐 globe for language. The transcript streams above the sheet 1–3 s behind, and extracted bits get lavender tags (drug · morning · night · after food · fix · test). If the doctor scrolls, the sheet collapses to a **black pill** (mic · bars · ● 0:42 · Stop). |
| D2b | **Processing** | The dots flatten, the ✓ becomes a spinner, and the mascot "thinks". |
| D3 | **Did Sollu get it right?** | One card per medicine: name + strength (▶ its clip), a big round −/+ dose stepper, ☀ ◐ ☾ timing pills, a before/after-food toggle, a days stepper. **Amber** = unsure name, so tap one of two suggestions. **Red** = dose out of range. Tap a card to highlight its source words. Swipe left to delete; "+ say another medicine". Tests and a review stepper at the bottom. Primary: **Yes, send to Lakshmi**. Secondary: **● Say a fix** (hold, then say "Metformin twice a day"). |
| D3b | **Sent** | A stamp animation: "அனுப்பியாச்சு · Sent". The mascot waves. |
| D4 | **Follow-ups tab** | Flags only: the patient's words in her script, ▶ her voice, Call back / Seen. No per-patient adherence tables. |

## 6. Patient phone (messaging thread)
Header: Dr. Priya Raman · *via Sollu*. Messages are WhatsApp-like, on the warm chat wallpaper.
| # | Moment | Content |
|---|---|---|
| P1 | **Plan arrives** | The doctor's voice-note bubble (avatar with a mic badge, ▶, a waveform with a scrub dot, duration, a **0.75× slow chip**, and the transcript under the bars). Then the **plan card** (a prescription-slip look: perforated top edge, an "Rx" mono label): ☀ காலை · Amlodipine · 1 ▶ / ☾ night · Metformin · 1 · சாப்பாட்டுக்கு அப்புறம் ▶ / 🧪 Sugar test · next week, plus a day strip. Then Sollu's line (mascot avatar): "Tablet நேரத்துல நான் ஞாபகப்படுத்துறேன் 🙂". |
| P2 | **Ask** | **Hold the mic** to record (trash · 0:03 · live bars · "‹ slide to cancel"). Her bubble shows the transcript. The reply is the doctor's own clip plus the matching card line. Unsafe topics get "Clinic-க்கு call பண்ணுங்க" with a call button; red flags get a 108 banner. |
| P3 | **Check-in** | A notification ring, then a Sollu message: "☾ Night tablet நேரம் · Metformin · சாப்பாட்டுக்கு அப்புறம்", ▶ the doctor's clip (auto-plays), **சாப்டீங்களா?**, then **three big tiles**: ✓ சாப்டேன் · ⏰ அப்புறம் · ⚠ சரியில்ல. Or she just holds the mic and says it. |
| P4 | **Logged** | Taken: "நன்றி அம்மா! 🙏", the day strip fills, "3 days on time". Problem: "Dr. Priya-க்கு சொல்லிட்டோம்" plus Clinic / 108 buttons, and the doctor's D4 flag lights up. Later: re-nudge in 30 min. |
| K | **Kannada** | The same components in ಕನ್ನಡ + English (Manjunath): ಮಾತ್ರೆ ತಗೊಂಡ್ರಾ? · ✓ ತಗೊಂಡೆ. |

## 7. Components
- **Audio:**
  - ElevenLabs UI (MIT, shadcn registry), restyled to Warm Flow: `waveform` + `audio-player` (voice bubbles, clip chips), `live-waveform` + `voice-button` (recording).
  - Fallback: our own SVG bars (played = ink, unplayed = line colour, scrub dot = voice-ink).
- **Recorder sheet** (doctor), **recording pill** (doctor, collapsed), **hold-to-record bar** (patient).
- **Med card** (doctor, editable), **plan slip** (patient, read-only), **check-in tiles**, **day strip**, **flag card**.
- **Mascot avatar** for Sollu's own messages and app states.

## 8. Brand: icon and mascot (final, see `brand.html`)
- **Icon = Sollu, the talking capsule (concept A, final).** A speech bubble whose body is a two-tone pill (marigold left, cream right), with an ink outline, two dot eyes, a small smile and terracotta cheeks. The same drawing is the app icon (cream or ink tile), the wordmark mark, and Sollu's avatar in chat.
- **States (only these four):** idle · listening (the mouth becomes live bars) · thinking (processing) · happy (taken / sent).
- The station motif, concerned and night states, and concepts B and C were dropped.

## 9. Copy voice
- Short, warm and respectful ("அம்மா", "நன்றி").
- Patient-facing strings use the patient's language mix. Doctor-facing UI is English, with the patient's words in their script.
- Never alarmist, except for red flags, which are direct: "உடனே hospital-க்கு போங்க · 108".
