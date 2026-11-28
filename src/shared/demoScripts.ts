// The lines a demoer reads aloud, per language mix. The speaker-box clips in public/demo/audio say exactly these.
// All clips were made with ElevenLabs eleven_v3 (female doctor voices; Tamil: Meera for Dr. Priya, Mangai for Lakshmi)
// and transcribed with Scribe v2 into scripts/fixtures/transcripts.

export type ScriptLang = 'ta' | 'hi' | 'kn';

export interface DemoScript {
  lang: ScriptLang;
  /** Label in the language switcher, written in its own script. */
  label: string;
  /** Scribe language code sent to /api/stt. */
  sttLang: 'tam' | 'hin' | 'kan';
  patient: { name: string; age: number; conditions: string };
  doctor: string;
  question: string;
  reply: string;
  clips: { doctor: string; question: string; reply: string };
}

export const DEMO_SCRIPTS: Record<ScriptLang, DemoScript> = {
  ta: {
    lang: 'ta',
    label: 'தமிழ் + English',
    sttLang: 'tam',
    patient: { name: 'Lakshmi', age: 68, conditions: 'BP · Sugar' },
    doctor:
      'சரி அம்மா, இந்த BP tablet Amlodipine five காலையில ஒண்ணு, Metformin five hundred night-ல சாப்பிட்டுட்டு அப்புறம் ஒண்ணு எடுத்துக்கணும். ஒரு மாசத்துக்கு. அதுக்கப்புறம் sugar test next week-க்கு எடுத்துக்கணும்.',
    question: 'Night tablet சாப்பாட்டுக்கு முன்னாடியா இல்லை அப்புறமா?',
    reply: 'இந்த tablet சாப்பிட்டேன் nightக்கு. ஆனா கொஞ்சம் தலை சுத்துது.',
    clips: { doctor: 'doctor-wrapup-ta', question: 'patient-question-ta', reply: 'patient-reply-ta' },
  },
  hi: {
    lang: 'hi',
    label: 'हिन्दी + English',
    sttLang: 'hin',
    patient: { name: 'Sharma ji', age: 62, conditions: 'BP · Sugar' },
    doctor:
      'ठीक है Sharma ji, ये BP की tablet Amlodipine five सुबह एक। Metformin five hundred रात को खाने के बाद एक, एक महीने तक। Sugar test next week करवा लीजिए।',
    question: 'Night वाली tablet खाने से पहले लेनी है या बाद में?',
    reply: 'Tablet रात को ले ली, पर थोड़ा चक्कर आ रहा है।',
    clips: { doctor: 'doctor-wrapup-hi', question: 'patient-question-hi', reply: 'patient-reply-hi' },
  },
  kn: {
    lang: 'kn',
    label: 'ಕನ್ನಡ + English',
    sttLang: 'kan',
    patient: { name: 'Manjunath', age: 54, conditions: 'BP · Cholesterol' },
    doctor:
      'ಸರಿ ಸರ್, ಈ BP tablet Telmisartan forty ಬೆಳಿಗ್ಗೆ ಒಂದು. Atorvastatin ten night ಊಟದ ನಂತರ ಒಂದು, ಒಂದು ತಿಂಗಳು. Lipid test next week ಮಾಡಿಸಿ.',
    question: 'Night ಮಾತ್ರೆ ಊಟಕ್ಕೆ ಮುಂಚೆನಾ, ನಂತರನಾ?',
    reply: 'ತಗೊಂಡೆ, ಆದ್ರೆ ಸ್ವಲ್ಪ ತಲೆ ಸುತ್ತುತ್ತೆ.',
    clips: { doctor: 'doctor-wrapup-kn', question: 'patient-question-kn', reply: 'patient-reply-kn' },
  },
};
