// English medical terms → one-line Tamil-script explanations for patients.
// Used by GlossText so elderly patients can tap any English medical term for a clear Tamil gloss.

export const GLOSSARY: Record<string, string> = {
  'BP tablet': 'ரத்த அழுத்தம் (BP) குறைக்க சாப்பிடும் மாத்திரை.',
  BP: 'ரத்த அழுத்தம் — இதயம் ரத்தத்தை அனுப்பும் வேகம்.',
  'sugar tablet': 'ரத்த சர்க்கரை அளவைக் கட்டுப்படுத்தும் மாத்திரை.',
  'sugar test': 'ரத்தத்தில் சர்க்கரை எவ்வளவு இருக்கிறது என்று பார்க்கும் பரிசோதனை.',
  'fasting sugar': 'காலையில் சாப்பிடாமல் வெறும் வயிற்றில் எடுக்கும் சர்க்கரை பரிசோதனை.',
  HbA1c: 'கடந்த மூன்று மாத சர்க்கரை சராசரியைக் காட்டும் ரத்தப் பரிசோதனை.',
  cholesterol: 'ரத்தத்தில் உள்ள கொழுப்பு அளவு.',
  'lipid profile': 'ரத்தத்தில் உள்ள நல்ல மற்றும் கெட்ட கொழுப்பு அளவைப் பார்க்கும் பரிசோதனை.',
  thyroid: 'கழுத்தில் உள்ள சுரப்பி — உடல் சக்தி மற்றும் எடையைக் கட்டுப்படுத்தும்.',
  TSH: 'தைராய்டு சுரப்பி சரியாக வேலை செய்கிறதா என்று பார்க்கும் பரிசோதனை.',
  ECG: 'இதயத் துடிப்பு சீராக இருக்கிறதா என்று பார்க்கும் பரிசோதனை.',
  'X-ray': 'எலும்பு அல்லது மார்புப் பகுதியை உள்ளே பார்க்கும் படம்.',
  ultrasound: 'வயிறு மற்றும் உள் உறுப்புகளைப் பார்க்கும் ஸ்கேன் பரிசோதனை.',
  'blood test': 'உடல் நலனைத் தெரிந்துகொள்ள எடுக்கும் ரத்தப் பரிசோதனை.',
  'urine test': 'சிறுநீரில் தொற்று அல்லது சர்க்கரை இருக்கிறதா என்று பார்க்கும் பரிசோதனை.',
  creatinine: 'சிறுநீரகம் (kidney) நன்றாக வேலை செய்கிறதா என்று பார்க்கும் பரிசோதனை.',
  hemoglobin: 'ரத்தத்தில் உள்ள சிவப்பு சத்து அளவு — குறைந்தால் சோர்வாக இருக்கும்.',
  antibiotic: 'உடலில் உள்ள கிருமித் தொற்றை (infection) அழிக்கும் மாத்திரை.',
  steroid: 'வீக்கம் மற்றும் அலர்ஜியைக் குறைக்க டாக்டர் தரும் மாத்திரை.',
  painkiller: 'உடல் வலி அல்லது தலைவலியைக் குறைக்கும் மாத்திரை.',
  antacid: 'வயிற்று எரிச்சல் மற்றும் கேஸ் தொல்லையைக் குறைக்கும் மருந்து.',
  'blood thinner': 'ரத்தம் கட்டியாகாமல் இதயத்தைப் பாதுகாக்கும் மாத்திரை.',
  insulin: 'ரத்த சர்க்கரையைக் குறைக்கப் போடும் ஊசி மருந்து.',
  inhaler: 'மூச்சுத்திணறல் வரும்போது வாய் வழியாக இழுக்கும் மருந்து.',
  nebulizer: 'மூச்சு எளிதாக விட ஆவி போல மருந்து கொடுக்கும் கருவி.',
  wheezing: 'மூச்சு விடும்போது நெஞ்சில் விசில் போல சத்தம் வருவது.',
  gastritis: 'வயிற்றில் அமிலம் அதிகரித்து எரிச்சல் அல்லது வலி வருவது.',
  vertigo: 'தலை சுற்றுவது போல அல்லது மயக்கம் வருவது போல உணர்வது.',
  hypertension: 'அதிக ரத்த அழுத்தம் (High BP).',
  diabetes: 'ரத்தத்தில் சர்க்கரை அளவு அதிகமாக இருக்கும் நிலை (நீரிழிவு).',
  'empty stomach': 'காலையில் சாப்பிடுவதற்கு முன் வெறும் வயிற்றில்.',
  review: 'மருந்து வேலை செய்கிறதா என்று பார்க்க மீண்டும் டாக்டரைச் சந்திப்பது.',
  'follow-up': 'அடுத்த பரிசோதனைக்காக மீண்டும் clinic-க்கு வருவது.',
  OD: 'ஒரு நாளைக்கு ஒரு வேளை மட்டும் சாப்பிட வேண்டும்.',
  BD: 'ஒரு நாளைக்கு இரண்டு வேளை — காலை மற்றும் இரவு.',
  TDS: 'ஒரு நாளைக்கு மூன்று வேளை — காலை, மதியம், இரவு.',
  SOS: 'வலி அல்லது காய்ச்சல் இருந்தால் மட்டும் தேவைப்படும்போது சாப்பிடவும்.',
};

const ESC_RE = /[.*+?^${}()|[\]\\]/g;
const esc = (s: string) => s.replace(ESC_RE, '\\$&');

/**
 * Terms from GLOSSARY that appear in `text` (case-insensitive, word-boundary safe),
 * ordered by first appearance. Shorter terms wholly overlapped by a longer match at
 * the same position (e.g. "BP" inside "BP tablet") are suppressed unless they also appear standalone.
 */
export function findTerms(text: string): string[] {
  if (!text) return [];
  const keys = Object.keys(GLOSSARY).sort((a, b) => b.length - a.length);
  const ranges: Array<{ key: string; start: number; end: number }> = [];

  for (const key of keys) {
    const re = new RegExp(`(?<![A-Za-z0-9])${esc(key)}(?![A-Za-z0-9])`, 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const overlapped = ranges.some((r) => start >= r.start && end <= r.end);
      if (!overlapped) {
        ranges.push({ key, start, end });
      }
    }
  }

  ranges.sort((a, b) => a.start - b.start);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of ranges) {
    if (!seen.has(r.key)) {
      seen.add(r.key);
      out.push(r.key);
    }
  }
  return out;
}
