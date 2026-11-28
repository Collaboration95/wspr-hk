// English lower-thirds for the Tamil demo clips, as word-index ranges of each clip's cached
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
};

export const CAPTIONS: Record<string, CaptionGroup[]> = {
  'doctor-wrapup-ta': [
    { from: 0, to: 8, text: 'This BP tablet, Amlodipine 5: one in the morning.' },
    { from: 9, to: 16, text: 'Metformin 500: one at night, after food.' },
    { from: 17, to: 27, text: 'For a month. Then a sugar test next week.' },
  ],
  'patient-question-ta': [{ from: 1, to: 6, text: 'The night tablet: before food, or after?' }],
  'patient-reply-ta': [
    { from: 0, to: 3, text: 'I took the night tablet.' },
    { from: 4, to: 7, text: 'But I feel a little dizzy.' },
  ],
};
