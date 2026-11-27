# Design inspiration (Mobbin, 28 Nov 2026) → Sollu interaction upgrades

## Doctor phone

**1. Recording uses Wispr Flow's own bottom sheet.** Flow's iOS recorder is a grey rounded sheet with × on the left, a black ✓ on the right, a dotted waveform in the centre, "Listening · iPhone Microphone" under it, and a 🌐 globe bottom-left for language. On Processing the dots flatten and the ✓ becomes a spinner. Headlines are a serif with an italic accent word and a hand-drawn orange underline ("Now, try dictating an *email*").
- Refs: [Flow listening](https://mobbin.com/screens/6f4b24a2-67a0-4af9-a1ee-9db4751e1a61) · [Flow processing](https://mobbin.com/screens/78813f92-1950-4b0a-8f48-28e3a5f46f3e) · [Flow idle](https://mobbin.com/screens/4f7aee71-c448-4d17-bd2d-c2abbd1e6101)
- → **Sollu:** the same sheet pattern. The globe opens Auto / தமிழ் / ಕನ್ನಡ. The transcript streams into the area above the sheet. × discards the visit, ✓ ends it. Familiar to Wispr judges without copying the screen.

**2. Compact recording pill while scrolling.** A black pill with mic, mini waveform, red dot and timer, and Stop. Refs: [Fabric](https://mobbin.com/screens/325b348f-5710-41f7-a879-dd9e18c494b3) · [Notion AI notes](https://mobbin.com/screens/02ba7855-7392-4218-acc7-1c9521149bdb)
- → The sheet collapses to this pill when the doctor scrolls the cards mid-visit, so recording continues.

**3. Transcript ↔ result highlighting.** Otter highlights the active transcript segments. Ref: [Otter](https://mobbin.com/screens/e01cb2e6-b43c-4ccc-8765-9012fde4a1a7)
- → Tapping a medicine card highlights the exact words it came from, and the reverse.

**4. "Did we get it right?" confirm.** A big question headline, a black "Yes, this is right" button and an outline "No, try again". Refs: [Lloyds](https://mobbin.com/screens/f7a27995-e8c7-4923-b1e6-9d53cd1e3559) · [Splitwise confirm items](https://mobbin.com/screens/bab6fc0a-6b74-4cb8-bd12-5d416fba63eb) (swipe a row to delete, "+ Add item") · [Alta](https://mobbin.com/screens/de433cf4-0b86-4e9f-986b-5d243f1bf498) (per-item ✓, plus "Add All" at the top)
- → Review screen headline: "Sollu-க்கு சரியா கேட்டுச்சா?" / "Did Sollu get it right?". Primary button: **Yes, send to Lakshmi**. Secondary: **● Say a fix**. Swipe left to remove a medicine; "+ say another medicine" to add one.

**5. Big round −/+ steppers.** Ref: [Flo](https://mobbin.com/screens/ebcc42f3-efa4-4020-8015-dcadeef823af) (water − 40 +, pill chips with a ✓ badge)
- → Dose and days steppers with large circular buttons; timing as pill chips with icons.

## Patient phone (messaging)

**6. WhatsApp voice bubble with its transcript underneath.** An avatar with a mic badge, play, a dot scrubber, and the transcript ("Hello") below the bars. Refs: [WhatsApp](https://mobbin.com/screens/30a3a9e6-8de9-4ddd-af26-9f6df791ae33) · [Instagram "View transcription"](https://mobbin.com/screens/674b1826-5513-4f83-ad23-89b4454e2129) · [Clubhouse waveform + text](https://mobbin.com/screens/4f5f4f46-9b33-46ed-8a54-924c57d3c5de)
- → Every voice message, hers or the doctor's clip, shows its mixed-script transcript under the waveform.

**7. Playback speed chip.** Ref: [Yubo ×1.5](https://mobbin.com/screens/309514ed-6055-4ad1-a258-a512f684e194)
- → **Twist: a 0.75× "slow" chip** for elderly patients. Most apps only speed up; ours slows down.

**8. Hold-to-record bar.** Trash, timer, live waveform, "‹ Slide left to cancel", ✓ to send. Refs: [Replika](https://mobbin.com/screens/8af2a2b7-e8a1-40d2-8ae4-57cc04338a65) · [Beside](https://mobbin.com/screens/66e343b2-3334-4d2b-9494-bc22ce3cf386)
- → The patient's ask and check-in replies use exactly the WhatsApp gesture she already knows.

**9. Check-in with three big actions.** Ref: [Finch](https://mobbin.com/screens/d1f1a30d-6d33-4701-a2e4-4a09bfbd4bfc) (Skip / ✓ Complete / Snooze as large icon tiles)
- → Check-in replies become three **large** tiles (✓ சாப்டேன் · ⏰ அப்புறம் · ⚠ சரியில்ல) instead of small chips. Better for elderly thumbs, and voice is still the main path.

**10. A warm acknowledgement.** Ref: [Greg](https://mobbin.com/screens/c4421331-7e24-4210-b630-19f9f12018eb) ("Thanks for the water! You're the best")
- → After "taken": "நன்றி அம்மா! 🙏" plus a small streak ("3 days on time").

**11. Day strip with progress.** Ref: [Apple Health medications](https://mobbin.com/screens/19cc770b-a386-48a5-9d6b-7a46a8c98685) (week circles filling up, "Logged ✓ Just now")
- → A compact day strip inside the plan card (☀ ☾ per day, filling as she logs) and the same strip on the doctor's Follow-ups tab.

Other refs seen: [Beside call summary](https://mobbin.com/screens/2014bebf-836e-42cd-a053-e8598ede22e5) (Reason / Summary + player), useful for the doctor's flag detail.
