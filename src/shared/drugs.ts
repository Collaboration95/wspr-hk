// Bundled list of the 10 most common primary-care outpatient medicines in India (no keys needed).
// Each entry carries usual tablet strengths, a safe adult maxDailyMg (above → red card),
// common Indian brand aliases / English STT variants, explicit Tamil / Devanagari / Kannada
// spellings (matched exact/near-exact only — ordinary Indic words are never fuzzy-matched),
// known Scribe look-alikes (rendered as amber cards suggesting the canonical drug),
// and patient-friendly purposes in English, Tamil, Hindi, and Kannada.
import type { DrugEntry, Lang } from './types';

export type DrugUnit = 'mg' | 'mcg' | 'IU';

export interface DrugCatalogEntry extends DrugEntry {
  purposeHi: string;
  purposeKn: string;
  /** Known spellings in Tamil, Devanagari, and Kannada script (exact/near-exact match only). */
  indicSpellings: string[];
  /** Latin brand aliases and close English STT spelling variants. */
  latinAliases: string[];
  /** Distinct-drug look-alikes Scribe produces (e.g. "glyburide" for Glimepiride) → amber card. */
  lookalikes: string[];
}

interface Purpose {
  en: string;
  ta: string;
  hi: string;
  kn: string;
}

const P = {
  pain: {
    en: 'pain and fever tablet',
    ta: 'வலி, காய்ச்சல் மாத்திரை',
    hi: 'दर्द और बुखार की गोली',
    kn: 'ನೋವು ಮತ್ತು ಜ್ವರದ ಮಾತ್ರೆ',
  },
  bp: {
    en: 'BP tablet',
    ta: 'BP மாத்திரை (ரத்த அழுத்தம் குறைக்க)',
    hi: 'BP की गोली (ब्लड प्रेशर कम करने के लिए)',
    kn: 'BP ಮಾತ್ರೆ (ರಕ್ತದೊತ್ತಡ ಕಡಿಮೆ ಮಾಡಲು)',
  },
  sugar: {
    en: 'sugar tablet',
    ta: 'சுகர் மாத்திரை (ரத்த சர்க்கரை குறைக்க)',
    hi: 'शुगर की गोली (ब्लड शुगर कम करने के लिए)',
    kn: 'ಶುಗರ್ ಮಾತ್ರೆ (ರಕ್ತದ ಸಕ್ಕರೆ ಕಡಿಮೆ ಮಾಡಲು)',
  },
  chol: {
    en: 'cholesterol tablet',
    ta: 'கொலஸ்ட்ரால் குறைக்கும் மாத்திரை',
    hi: 'कोलेस्ट्रॉल कम करने की गोली',
    kn: 'ಕೊಲೆಸ್ಟ್ರಾಲ್ ಕಡಿಮೆ ಮಾಡುವ ಮಾತ್ರೆ',
  },
  acid: {
    en: 'gas / acidity tablet',
    ta: 'கேஸ், நெஞ்சு எரிச்சல் மாத்திரை',
    hi: 'गैस और एसिडिटी की गोली',
    kn: 'ಗ್ಯಾಸ್, ಅಸಿಡಿಟಿ ಮಾತ್ರೆ',
  },
  allergy: {
    en: 'allergy tablet',
    ta: 'அலர்ஜி, தும்மல், அரிப்பு மாத்திரை',
    hi: 'एलर्जी, छींक और खुजली की गोली',
    kn: 'ಅಲರ್ಜಿ, ಸೀನು, ತುರಿಕೆ ಮಾತ್ರೆ',
  },
  antibiotic: {
    en: 'antibiotic (infection tablet)',
    ta: 'தொற்றுக்கான antibiotic மாத்திரை',
    hi: 'इन्फेक्शन की एंटीबायोटिक गोली',
    kn: 'ಸೋಂಕಿನ antibiotic ಮಾತ್ರೆ',
  },
} satisfies Record<string, Purpose>;

function drug(spec: {
  name: string;
  latinAliases: string[];
  indicSpellings: string[];
  lookalikes?: string[];
  strengthsMg: number[];
  maxDailyMg: number;
  purpose: Purpose;
}): DrugCatalogEntry {
  return {
    name: spec.name,
    aliases: [...spec.latinAliases, ...spec.indicSpellings],
    latinAliases: spec.latinAliases,
    indicSpellings: spec.indicSpellings,
    lookalikes: spec.lookalikes ?? [],
    strengthsMg: spec.strengthsMg,
    maxDailyMg: spec.maxDailyMg,
    purposeEn: spec.purpose.en,
    purposeTa: spec.purpose.ta,
    purposeHi: spec.purpose.hi,
    purposeKn: spec.purpose.kn,
  };
}

export const DRUGS: DrugCatalogEntry[] = [
  drug({
    name: 'Paracetamol',
    latinAliases: [
      'Dolo', 'Dolo 650', 'Crocin', 'Calpol', 'Pacimol', 'P 650', 'PCM', 'Acetaminophen', 'Febrex', 'Metacin',
      'paracetmol', 'parasitamol', 'paracitamol', 'parcetamol', 'paracetamal',
    ],
    indicSpellings: [
      // Tamil
      'பாராசிட்டமால்', 'பாராசிடமால்', 'பாரசிட்டமால்', 'பாரசிடமால்', 'டோலோ', 'குரோசின்', 'கால்பால்',
      // Devanagari
      'पैरासिटामोल', 'पैरासीटामोल', 'पेरासिटामोल', 'डोलो', 'क्रोसिन', 'कैलपोल',
      // Kannada
      'ಪ್ಯಾರಸಿಟಮಾಲ್', 'ಪ್ಯಾರಾಸಿಟಮಾಲ್', 'ಪ್ಯಾರಸಿಟಮೋಲ್', 'ಡೋಲೋ', 'ಕ್ರೋಸಿನ್', 'ಕ್ಯಾಲ್ಪೋಲ್',
    ],
    strengthsMg: [325, 500, 650, 1000],
    maxDailyMg: 4000,
    purpose: P.pain,
  }),
  drug({
    name: 'Amlodipine',
    latinAliases: [
      'Amlong', 'Stamlo', 'Amlodac', 'Amlokind', 'Amlip', 'Amlopres', 'Norvasc',
      'amlo dipine', 'amlodepin', 'amlodipin', 'amladipine', 'amlodapine',
    ],
    indicSpellings: [
      // Tamil
      'அம்லோடிபின்', 'ஆம்லோடிபின்', 'அம்லோடிபைன்', 'அம்லாங்', 'ஸ்டாம்லோ',
      // Devanagari
      'एम्लोडिपिन', 'एम्लोडिपीन', 'अम्लोडिपिन', 'अम्लोडिपीन', 'एमलोडिपिन', 'एम्लोंग', 'स्टैमलो',
      // Kannada
      'ಅಮ್ಲೋಡಿಪಿನ್', 'ಆಮ್ಲೋಡಿಪಿನ್', 'ಅಮ್ಲೋಡಿಪೈನ್', 'ಅಮ್ಲಾಂಗ್', 'ಸ್ಟಾಮ್ಲೋ',
    ],
    strengthsMg: [2.5, 5, 10],
    maxDailyMg: 10,
    purpose: P.bp,
  }),
  drug({
    name: 'Metformin',
    latinAliases: [
      'Glycomet', 'Glyciphage', 'Obimet', 'Gluformin', 'Glucophage', 'Metlong',
      'met forming', 'metformine', 'metphormin', 'metformin sr', 'metfor min',
    ],
    indicSpellings: [
      // Tamil
      'மெட்ஃபார்மின்', 'மெட்பார்மின்', 'மெட் பார்மின்', 'மெட்ஃபார்மீன்', 'கிளைகோமெட்',
      // Devanagari
      'मेटफॉर्मिन', 'मेटफोर्मिन', 'मेटफॉरमिन', 'ग्लाइकोमेट', 'ग्लायकोमेट',
      // Kannada
      'ಮೆಟ್ಫಾರ್ಮಿನ್', 'ಮೆಟ್‌ಫಾರ್ಮಿನ್', 'ಮೆಟ್ ಫಾರ್ಮಿನ್', 'ಗ್ಲೈಕೋಮೆಟ್',
    ],
    strengthsMg: [250, 500, 850, 1000],
    maxDailyMg: 2550,
    purpose: P.sugar,
  }),
  drug({
    name: 'Telmisartan',
    latinAliases: [
      'Telma', 'Telmikind', 'Telsar', 'Telvas', 'Telpres', 'Telmisat',
      'telmi sartan', 'telmisarten', 'telmisartin',
    ],
    indicSpellings: [
      // Tamil
      'டெல்மிசார்டன்', 'டெல்மிசார்ட்டன்', 'டெல்மா',
      // Devanagari
      'टेल्मीसार्टन', 'टेल्मिसार्टन', 'टेलमीसार्टन', 'टेल्मा',
      // Kannada
      'ಟೆಲ್ಮಿಸಾರ್ಟನ್', 'ಟೆಲ್ಮೀಸಾರ್ಟನ್', 'ಟೆಲ್ಮಾ',
    ],
    strengthsMg: [20, 40, 80],
    maxDailyMg: 80,
    purpose: P.bp,
  }),
  drug({
    name: 'Atorvastatin',
    latinAliases: [
      'Lipitor', 'Atorva', 'Storvas', 'Atocor', 'Tonact', 'Aztor', 'Atorlip', 'Lipvas',
      'atorvastin', 'atorva statin', 'atorvastatine', 'atrovastatin',
    ],
    indicSpellings: [
      // Tamil
      'அடோர்வாஸ்டாடின்', 'அட்டோர்வாஸ்டாட்டின்', 'அடோர்வா', 'லிப்பிட்டார்',
      // Devanagari
      'एटोरवास्टेटिन', 'अटोरवास्टेटिन', 'एटॉरवास्टेटिन', 'एटोर्वास्टैटिन', 'एटोर्वा', 'लिपिटर',
      // Kannada
      'ಅಟೋರ್ವಾಸ್ಟಾಟಿನ್', 'ಅಟೋರ್ವಸ್ಟಾಟಿನ್', 'ಅಟೋರ್ವಾ', 'ಲಿಪಿಟರ್',
    ],
    strengthsMg: [10, 20, 40, 80],
    maxDailyMg: 80,
    purpose: P.chol,
  }),
  drug({
    name: 'Pantoprazole',
    latinAliases: [
      'Pan', 'Pan 40', 'Pantocid', 'Pantop', 'Pan D', 'Pantodac', 'Nupenta',
      'pantaprazole', 'panto prazole', 'pantoprazol',
    ],
    indicSpellings: [
      // Tamil
      'பான்டோப்ரஸோல்', 'பான்டோப்ரசோல்', 'பான்டோப்ராசோல்', 'பான்டோசிட்', 'பான் 40',
      // Devanagari
      'पैंटोप्राजोल', 'पेंटोप्राजोल', 'पैन्टोप्राज़ोल', 'पैंटोसिड', 'पैन 40',
      // Kannada
      'ಪ್ಯಾಂಟೊಪ್ರಜೋಲ್', 'ಪ್ಯಾಂಟೋಪ್ರಜೋಲ್', 'ಪ್ಯಾಂಟೊಸಿಡ್',
    ],
    strengthsMg: [20, 40],
    maxDailyMg: 80,
    purpose: P.acid,
  }),
  drug({
    name: 'Cetirizine',
    latinAliases: [
      'Okacet', 'Cetzine', 'Alerid', 'Zyrtec', 'Cetcip',
      'citrizine', 'cetrizine', 'setrizine', 'citirizine', 'cetirizin',
    ],
    indicSpellings: [
      // Tamil
      'செட்டிரிசின்', 'செட்ரிசின்', 'செடிரிசின்', 'ஒகாசெட்', 'செட்சின்',
      // Devanagari
      'सिटिरीज़िन', 'सेटिरीज़िन', 'सिट्रिज़िन', 'सेटिरिजिन', 'सिटिरिजिन', 'ओकासेट', 'सेटज़िन',
      // Kannada
      'ಸೆಟಿರಿಜಿನ್', 'ಸೆಟಿರಿಜೀನ್', 'ಸಿಟಿರಿಜಿನ್', 'ಒಕಾಸೆಟ್',
    ],
    strengthsMg: [5, 10],
    maxDailyMg: 10,
    purpose: P.allergy,
  }),
  drug({
    name: 'Azithromycin',
    latinAliases: [
      'Azee', 'Azithral', 'Zithromax', 'Aziwok', 'Azax',
      'azithromicin', 'azithro', 'azitromycin',
    ],
    indicSpellings: [
      // Tamil
      'அசித்ரோமைசின்', 'அஸித்ரோமைசின்', 'அசித்ரால்', 'அஸீ',
      // Devanagari
      'एज़िथ्रोमाइसिन', 'एजिथ्रोमाइसिन', 'अज़िथ्रोमाइसिन', 'अजिथ्रोमाइसिन', 'एज़ी', 'एज़िथ्रल',
      // Kannada
      'ಅಜಿತ್ರೊಮೈಸಿನ್', 'ಅಝಿತ್ರೊಮೈಸಿನ್', 'ಅಜಿತ್ರಲ್',
    ],
    strengthsMg: [250, 500],
    maxDailyMg: 500,
    purpose: P.antibiotic,
  }),
  drug({
    name: 'Amoxicillin',
    latinAliases: [
      'Mox', 'Novamox', 'Amoxil', 'Amoxycillin',
      'amoxicilin', 'amoxcillin', 'amoxycilin',
    ],
    indicSpellings: [
      // Tamil
      'அமாக்சிசிலின்', 'அமொக்சிசிலின்', 'அமாக்ஸிசிலின்', 'மாக்ஸ்',
      // Devanagari
      'एमोक्सिसिलिन', 'अमोक्सिसिलिन', 'एमॉक्सिसिलिन', 'मॉक्स',
      // Kannada
      'ಅಮೋಕ್ಸಿಸಿಲಿನ್', 'ಅಮಾಕ್ಸಿಸಿಲಿನ್', 'ಮಾಕ್ಸ್',
    ],
    strengthsMg: [250, 500],
    maxDailyMg: 3000,
    purpose: P.antibiotic,
  }),
  drug({
    name: 'Glimepiride',
    latinAliases: [
      'Amaryl', 'Glimy', 'Glimestar', 'Glimisave',
      'glimipride', 'glimepride', 'glimiperide', 'glimperide',
    ],
    indicSpellings: [
      // Tamil
      'கிளிமிபிரைட்', 'கிளைமிபிரைட்', 'கிளிமெபிரைட்', 'கிளிமைபிரைட்', 'அமாரில்',
      // Devanagari
      'ग्लिमेपिराइड', 'ग्लिमीपिराइड', 'ग्लाइमेपिराइड', 'ग्लिमेप्राइड', 'अमारिल',
      // Kannada
      'ಗ್ಲಿಮೆಪಿರೈಡ್', 'ಗ್ಲಿಮಿಪಿರೈಡ್', 'ಅಮಾರಿಲ್',
    ],
    lookalikes: ['glyburide', 'glibenclamide', 'gliclazide', 'glipizide'],
    strengthsMg: [0.5, 1, 2, 3, 4],
    maxDailyMg: 8,
    purpose: P.sugar,
  }),
];

/** Canonical names of the 10 supported primary-care medicines. */
export const CANONICAL_DRUG_NAMES = DRUGS.map((entry) => entry.name);

/** Unit the strength numbers are in, when not mg (all 10 primary-care drugs are mg). */
export const DRUG_UNITS: Record<string, DrugUnit> = {};

export function unitOf(name: string): DrugUnit {
  return DRUG_UNITS[name] ?? 'mg';
}

const BY_NAME = new Map(DRUGS.map((x) => [x.name.toLowerCase(), x]));

/** Exact (case-insensitive) lookup by canonical name. */
export function drugByName(name: string): DrugCatalogEntry | undefined {
  return BY_NAME.get(name.trim().toLowerCase());
}

/** Localized one-line purpose for a canonical medicine name. */
export function purposeOf(name: string, lang: Lang): string | undefined {
  const entry = drugByName(name);
  if (!entry) return undefined;
  if (lang === 'hi') return entry.purposeHi;
  if (lang === 'kn') return entry.purposeKn;
  if (lang === 'en') return entry.purposeEn;
  return entry.purposeTa;
}
