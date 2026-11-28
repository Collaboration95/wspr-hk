// Patient-facing strings, written as spoken: Tamil/Hindi/Kannada in their own script, English words in English.
import type { Food, Timing } from '../../shared/types';
import type { PatientLang } from './demoData';

export interface PatientStrings {
  timing: Record<Timing, string>;
  food: Record<Exclude<Food, 'any'>, string>;
  medicine: string; // ℞ label
  days: (n: number) => string;
  tablets: (n: number) => string;
  nextWeek: string;
  inDays: (n: number) => string;
  willRemind: string;
  holdToAsk: string;
  orSay: string;
  tabletTime: (t: Timing) => string;
  takenQ: string;
  tiles: { taken: string; later: string; problem: string };
  takenLogged: (name: string) => string;
  toldDoctor: string;
  callIfWorse: string;
  thanks: string;
  laterOk: string;
  callClinic: string;
  emergency: string;
  onTime: (n: number) => string;
  today: string;
  cancel: string;
  /** The doctor's "sent" stamp, in the patient's language. */
  sent: string;
}

const TA: PatientStrings = {
  timing: { morning: 'காலை', afternoon: 'மதியம்', night: 'Night' },
  food: { after: 'சாப்பாட்டுக்கு அப்புறம்', before: 'சாப்பாட்டுக்கு முன்னாடி' },
  medicine: '℞ மருந்து',
  days: (n) => `${n} நாள்`,
  tablets: (n) => `${n} tablet`,
  nextWeek: 'next week',
  inDays: (n) => `${n} நாள்ல`,
  willRemind: 'Tablet நேரத்துல நான் ஞாபகப்படுத்துறேன் 🙂',
  holdToAsk: 'Hold to ask · கேளுங்க',
  orSay: 'Or just say it · சொல்லுங்க',
  tabletTime: (t) => `${t === 'night' ? '☾ Night' : t === 'morning' ? '☀ காலை' : '◐ மதியம்'} tablet நேரம்`,
  takenQ: 'சாப்டீங்களா?',
  tiles: { taken: 'சாப்டேன்', later: 'அப்புறம்', problem: 'சரியில்ல' },
  takenLogged: (name) => `✓ ${name} சாப்டாச்சு`,
  toldDoctor: 'Dr. Priya-க்கு சொல்லிட்டோம்.',
  callIfWorse: 'அதிகமானா உடனே call பண்ணுங்க.',
  thanks: 'நன்றி அம்மா 🙏',
  laterOk: 'சரி அம்மா, 30 நிமிஷத்துல மறுபடி கேக்கறேன்.',
  callClinic: 'இதுக்கு Clinic-க்கு call பண்ணுங்க.',
  emergency: 'உடனே hospital-க்கு போங்க · 108',
  onTime: (n) => `${n} நாள் on time`,
  today: 'Today',
  cancel: '‹ cancel',
  sent: 'அனுப்பியாச்சு',
};

const KN: PatientStrings = {
  timing: { morning: 'ಬೆಳಿಗ್ಗೆ', afternoon: 'ಮಧ್ಯಾಹ್ನ', night: 'Night' },
  food: { after: 'ಊಟದ ನಂತರ', before: 'ಊಟಕ್ಕೆ ಮುಂಚೆ' },
  medicine: '℞ ಔಷಧಿ',
  days: (n) => `${n} ದಿನ`,
  tablets: (n) => `${n} tablet`,
  nextWeek: 'next week',
  inDays: (n) => `${n} ದಿನದಲ್ಲಿ`,
  willRemind: 'ಮಾತ್ರೆ ಸಮಯಕ್ಕೆ ನಾನು ನೆನಪಿಸುತ್ತೇನೆ 🙂',
  holdToAsk: 'Hold to ask · ಕೇಳಿ',
  orSay: 'Or just say it · ಹೇಳಿ',
  tabletTime: (t) => `${t === 'night' ? '☾ Night' : t === 'morning' ? '☀ ಬೆಳಿಗ್ಗೆ' : '◐ ಮಧ್ಯಾಹ್ನ'} ಮಾತ್ರೆ ಸಮಯ`,
  takenQ: 'ಮಾತ್ರೆ ತಗೊಂಡ್ರಾ?',
  tiles: { taken: 'ತಗೊಂಡೆ', later: 'ಆಮೇಲೆ', problem: 'ಸರಿ ಇಲ್ಲ' },
  takenLogged: (name) => `✓ ${name} ತಗೊಂಡಾಯ್ತು`,
  toldDoctor: 'Dr. Priya-ಗೆ ಹೇಳಿದ್ದೇವೆ.',
  callIfWorse: 'ಜಾಸ್ತಿ ಆದ್ರೆ ತಕ್ಷಣ call ಮಾಡಿ.',
  thanks: 'ಧನ್ಯವಾದ ಸರ್ 🙏',
  laterOk: 'ಸರಿ ಸರ್, 30 ನಿಮಿಷದಲ್ಲಿ ಮತ್ತೆ ಕೇಳುತ್ತೇನೆ.',
  callClinic: 'ಇದಕ್ಕೆ Clinic-ಗೆ call ಮಾಡಿ.',
  emergency: 'ತಕ್ಷಣ hospital-ಗೆ ಹೋಗಿ · 108',
  onTime: (n) => `${n} ದಿನ on time`,
  today: 'Today',
  cancel: '‹ cancel',
  sent: 'ಕಳುಹಿಸಲಾಗಿದೆ',
};

const HI: PatientStrings = {
  timing: { morning: 'सुबह', afternoon: 'दोपहर', night: 'Night' },
  food: { after: 'खाने के बाद', before: 'खाने से पहले' },
  medicine: '℞ दवा',
  days: (n) => `${n} दिन`,
  tablets: (n) => `${n} tablet`,
  nextWeek: 'next week',
  inDays: (n) => `${n} दिन में`,
  willRemind: 'Tablet के time पर मैं याद दिलाऊँगा 🙂',
  holdToAsk: 'Hold to ask · पूछिए',
  orSay: 'Or just say it · बोलिए',
  tabletTime: (t) => `${t === 'night' ? '☾ Night' : t === 'morning' ? '☀ सुबह' : '◐ दोपहर'} tablet का time`,
  takenQ: 'Tablet ले ली?',
  tiles: { taken: 'ले ली', later: 'बाद में', problem: 'ठीक नहीं' },
  takenLogged: (name) => `✓ ${name} ले ली`,
  toldDoctor: 'Dr. Priya को बता दिया है।',
  callIfWorse: 'ज़्यादा हो तो तुरंत call कीजिए।',
  thanks: 'धन्यवाद जी 🙏',
  laterOk: 'ठीक है जी, 30 मिनट में फिर पूछूँगा।',
  callClinic: 'इसके लिए Clinic को call कीजिए।',
  emergency: 'तुरंत hospital जाइए · 108',
  onTime: (n) => `${n} दिन on time`,
  today: 'Today',
  cancel: '‹ cancel',
  sent: 'भेज दिया',
};

const BY_LANG: Record<PatientLang, PatientStrings> = { ta: TA, hi: HI, kn: KN };
export const strings = (lang: PatientLang): PatientStrings => BY_LANG[lang] ?? TA;

export const TIMING_ICON: Record<Timing, string> = { morning: '☀', afternoon: '◐', night: '☾' };
