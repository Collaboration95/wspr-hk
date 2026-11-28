// English lower-thirds for the Tamil and Hindi demo clips, as word-index ranges of each clip's cached
// Scribe transcript (scripts/fixtures/transcripts/<clip>.json). A played slice of a clip shows the groups it covers.
export interface CaptionGroup {
  from: number; // first word index
  to: number; // last word index (inclusive)
  text: string;
}

export const SPEAKER: Record<string, string> = {
  'doctor-wrapup-ta': 'Dr. Priya',
  'patient-question-ta': 'Lakshmi',
  'patient-reply-ta': 'Lakshmi',
  'doctor-wrapup-hi': 'Dr. Priya',
  'patient-question-hi': 'Sharma ji',
  'patient-reply-hi': 'Sharma ji',
};

export const CAPTIONS: Record<string, CaptionGroup[]> = {
  'doctor-wrapup-ta': [
    { from: 0, to: 8, text: 'This BP tablet, Amlodipine 5: one in the morning.' },
    { from: 9, to: 16, text: 'Metformin 500: one at night, after food.' },
    { from: 17, to: 24, text: 'For a month. Then a sugar test next week.' },
  ],
  'patient-question-ta': [{ from: 0, to: 5, text: 'The night tablet: before food, or after?' }],
  'patient-reply-ta': [
    { from: 0, to: 3, text: 'I took the night tablet.' },
    { from: 4, to: 7, text: 'But I feel a little dizzy.' },
  ],
  'doctor-wrapup-hi': [
    { from: 0, to: 11, text: 'OK Sharma ji. This BP tablet, Amlodipine 5: one in the morning.' },
    { from: 12, to: 22, text: 'Metformin 500: one at night, after food, for a month.' },
    { from: 23, to: 28, text: 'Get a sugar test done next week.' },
  ],
  'patient-question-hi': [{ from: 0, to: 10, text: 'The night tablet: before food, or after?' }],
  'patient-reply-hi': [
    { from: 0, to: 4, text: 'I took the tablet at night.' },
    { from: 5, to: 10, text: 'But I feel a little dizzy.' },
  ],
};
