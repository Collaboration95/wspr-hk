// Script-aware rule-based plan parser & drug normalizer (no API keys needed).
// Supports Tamil script + English, Romanised Tanglish, Kannada script + English, and basic Hindi numbers.
// Every parsed card and field carries inclusive [startWordIndex, endWordIndex] spans over the
// whitespace token list (or caller-supplied STT words array) so the UI can slice doctor audio clips.

import { DRUGS, unitOf } from './drugs';
import type { CardStatus, DrugEntry, FollowUpCard, Food, MedicineCard, Plan, Timing } from './types';

/** Inclusive [startWordIndex, endWordIndex] over the whitespace token list (0-based). */
export type SourceSpan = [startWordIndex: number, endWordIndex: number];

/** Token item accepted by parsePlan (either a plain string or an STT word object with timings). */
export type WordInput = string | { text: string; start?: number; end?: number };

export interface MedicineFieldSpans {
  name?: SourceSpan;
  strengthMg?: SourceSpan;
  dose?: SourceSpan;
  timing?: SourceSpan;
  food?: SourceSpan;
  durationDays?: SourceSpan;
}

export interface FollowUpFieldSpans {
  tests?: SourceSpan;
  followUpInDays?: SourceSpan;
}

export interface ParsedMedicineCard extends MedicineCard {
  sourceSpan?: SourceSpan;
  fieldSpans?: MedicineFieldSpans;
}

export interface ParsedFollowUpCard extends FollowUpCard {
  sourceSpan?: SourceSpan;
  fieldSpans?: FollowUpFieldSpans;
}

export interface ParsedPlan extends Plan {
  medicines: ParsedMedicineCard[];
  followUp: ParsedFollowUpCard;
  tokens?: string[];
}

export interface DrugMatchCandidate {
  drug: DrugEntry;
  score: number;
}

export interface DrugMatchResult {
  best: DrugMatchCandidate | null;
  candidates: DrugMatchCandidate[];
}

// ============================================================================
// Tokenization & script normalization
// ============================================================================

export function tokenizeWords(transcript: string, words?: WordInput[]): string[] {
  if (words && words.length > 0) {
    return words.map((w) => (typeof w === 'string' ? w : w.text));
  }
  return transcript.trim().split(/\s+/).filter(Boolean);
}

const LEADING_PUNCT = /^[\s"'“”‘’([{«—–-]+/;
const TRAILING_PUNCT = /[\s"'“”‘’)\]}».,!?;:…—–-]+$/;

export function cleanToken(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(LEADING_PUNCT, '')
    .replace(TRAILING_PUNCT, '')
    .trim();
}

/**
 * Normalize a token by lowercasing and stripping Tamil/Tanglish/Kannada case suffixes
 * attached either with a hyphen ("night-ல", "week-க்கு", "month-la") or glued directly
 * onto a Latin word ("nightக்கு", "weekக்கு", "nightல").
 * Pure Tamil/Kannada tokens are kept intact so real words are never truncated.
 */
export function stripCaseSuffix(s: string): string {
  let out = s.toLowerCase();
  // Hyphenated Tamil/Tanglish/Kannada suffix on any stem
  out = out.replace(/-(லயும்|லிருந்து|க்கு|ல|ஆ|உம்|தான்|la|ku|ukku|kku|a|um|thaan|ge|alli)$/i, '');
  // Directly glued Tamil/Kannada suffix on a Latin stem (e.g. "nightக்கு", "weekக்கு", "nightல", "clinicக்கு")
  out = out.replace(/^([a-z0-9]+)(லயும்|லிருந்து|க்கு|ல|ஆ|உம்|தான்|ಗೆ|ಅಲ್ಲಿ)$/i, '$1');
  return out;
}

function hasSentenceBreakAfter(raw: string): boolean {
  return /[.!?;…\n]$/.test(raw.replace(/["'”’)\]]+$/, ''));
}

function hasHardPeriodAfter(raw: string): boolean {
  const s = raw.replace(/["'”’)\]]+$/, '');
  return /(?<!\.)[.!?;]$/.test(s);
}

function hasCommaAfter(raw: string): boolean {
  return /,$/.test(raw.replace(/["'”’)\]]+$/, ''));
}

// ============================================================================
// Indic (Tamil + Kannada) → Latin phonetic transliteration
// ============================================================================

const TAMIL_VOWELS: Record<string, string> = {
  'அ': 'a', 'ஆ': 'a', 'இ': 'i', 'ஈ': 'i', 'உ': 'u', 'ஊ': 'u',
  'எ': 'e', 'ஏ': 'e', 'ஐ': 'ai', 'ஒ': 'o', 'ஓ': 'o', 'ஔ': 'au',
};

const TAMIL_CONSONANTS: Record<string, string> = {
  'க': 'k', 'ங': 'ng', 'ச': 's', 'ஜ': 'j', 'ஞ': 'n', 'ட': 't', 'ண': 'n',
  'த': 't', 'ந': 'n', 'ன': 'n', 'ப': 'p', 'ம': 'm', 'ய': 'y', 'ர': 'r',
  'ற': 'r', 'ல': 'l', 'ள': 'l', 'ழ': 'l', 'வ': 'v', 'ஷ': 'sh', 'ஸ': 's',
  'ஹ': 'h',
};

const TAMIL_SIGNS: Record<string, string> = {
  'ா': 'a', 'ி': 'i', 'ீ': 'i', 'ு': 'u', 'ூ': 'u',
  'ெ': 'e', 'ே': 'e', 'ை': 'ai', 'ொ': 'o', 'ோ': 'o', 'ௌ': 'au',
};

const KANNADA_VOWELS: Record<string, string> = {
  'ಅ': 'a', 'ಆ': 'a', 'ಇ': 'i', 'ಈ': 'i', 'ಉ': 'u', 'ಊ': 'u', 'ಋ': 'ru',
  'ಎ': 'e', 'ಏ': 'e', 'ಐ': 'ai', 'ಒ': 'o', 'ಓ': 'o', 'ಔ': 'au',
};

const KANNADA_CONSONANTS: Record<string, string> = {
  'ಕ': 'k', 'ಖ': 'k', 'ಗ': 'g', 'ಘ': 'g', 'ಙ': 'ng',
  'ಚ': 'ch', 'ಛ': 'ch', 'ಜ': 'j', 'ಝ': 'j', 'ಞ': 'n',
  'ಟ': 't', 'ಠ': 't', 'ಡ': 'd', 'ಢ': 'd', 'ಣ': 'n',
  'ತ': 't', 'ಥ': 't', 'ದ': 'd', 'ಧ': 'd', 'ನ': 'n',
  'ಪ': 'p', 'ಫ': 'f', 'ಬ': 'b', 'ಭ': 'b', 'ಮ': 'm',
  'ಯ': 'y', 'ರ': 'r', 'ಱ': 'r', 'ಲ': 'l', 'ಳ': 'l', 'ವ': 'v',
  'ಶ': 'sh', 'ಷ': 'sh', 'ಸ': 's', 'ಹ': 'h',
};

const KANNADA_SIGNS: Record<string, string> = {
  'ಾ': 'a', 'ಿ': 'i', 'ೀ': 'i', 'ು': 'u', 'ೂ': 'u', 'ೃ': 'ru',
  'ೆ': 'e', 'ೇ': 'e', 'ೈ': 'ai', 'ೊ': 'o', 'ೋ': 'o', 'ೌ': 'au',
};

export function transliterateIndicToLatin(input: string): string {
  const s = input.replace(/[\u200B-\u200D\uFEFF]/g, '');
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const next = s[i + 1] ?? '';

    if (ch === 'ஃ' && next === 'ப') {
      const after = s[i + 2] ?? '';
      if (after === '்') {
        out += 'f';
        i += 2;
      } else if (TAMIL_SIGNS[after]) {
        out += 'f' + TAMIL_SIGNS[after];
        i += 2;
      } else {
        out += 'fa';
        i += 1;
      }
      continue;
    }

    if (TAMIL_VOWELS[ch]) {
      out += TAMIL_VOWELS[ch];
      continue;
    }
    if (TAMIL_CONSONANTS[ch]) {
      if (next === '்') {
        out += TAMIL_CONSONANTS[ch];
        i += 1;
      } else if (TAMIL_SIGNS[next]) {
        out += TAMIL_CONSONANTS[ch] + TAMIL_SIGNS[next];
        i += 1;
      } else {
        out += TAMIL_CONSONANTS[ch] + 'a';
      }
      continue;
    }

    if (KANNADA_VOWELS[ch]) {
      out += KANNADA_VOWELS[ch];
      continue;
    }
    if (KANNADA_CONSONANTS[ch]) {
      if (next === '್') {
        out += KANNADA_CONSONANTS[ch];
        i += 1;
      } else if (KANNADA_SIGNS[next]) {
        out += KANNADA_CONSONANTS[ch] + KANNADA_SIGNS[next];
        i += 1;
      } else {
        out += KANNADA_CONSONANTS[ch] + 'a';
      }
      continue;
    }
    if (ch === 'ಂ') {
      out += 'm';
      continue;
    }

    out += ch;
  }
  return out;
}

// ============================================================================
// Fuzzy + phonetic drug matching
// ============================================================================

function normRawKey(s: string): string {
  return s
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .toLowerCase()
    .replace(/[-_./]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normLatin(s: string): string {
  const hasIndic = /[\u0B80-\u0CFF]/.test(s);
  const base = hasIndic ? transliterateIndicToLatin(s) : s;
  return base.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Phonetic fold tuned for Indian English / Tamil / Kannada drug pronunciation & STT errors. */
function phoneticKey(s: string): string {
  let p = normLatin(s);
  if (!p) return '';
  p = p
    .replace(/ph/g, 'f')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c/g, 'k')
    .replace(/q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/z/g, 's')
    .replace(/w/g, 'v')
    .replace(/y/g, 'i')
    .replace(/ee|ea/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/bh/g, 'b')
    .replace(/gh/g, 'g')
    .replace(/kh/g, 'k')
    .replace(/sh/g, 's')
    .replace(/d/g, 't')
    .replace(/b/g, 'p')
    .replace(/g/g, 'k')
    .replace(/(.)\1+/g, '$1');
  return p;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Int32Array(n + 1);
  const curr = new Int32Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev.set(curr);
  }
  return prev[n];
}

function diceSimilarity(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const grams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const g = a.slice(i, i + 2);
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  let inter = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const g = b.slice(i, i + 2);
    const c = grams.get(g) ?? 0;
    if (c > 0) {
      inter++;
      grams.set(g, c - 1);
    }
  }
  return (2 * inter) / (a.length - 1 + (b.length - 1));
}

interface IndexedDrugTerm {
  drug: DrugEntry;
  rawKey: string;
  latin: string;
  phon: string;
  isCanonical: boolean;
}

const DRUG_INDEX: IndexedDrugTerm[] = [];
const EXACT_MAP = new Map<string, DrugEntry>();

for (const drug of DRUGS) {
  const terms = [drug.name, ...drug.aliases];
  for (let i = 0; i < terms.length; i++) {
    const rawKey = normRawKey(terms[i]);
    const latin = normLatin(terms[i]);
    const phon = phoneticKey(terms[i]);
    if (!rawKey) continue;
    if (!EXACT_MAP.has(rawKey)) EXACT_MAP.set(rawKey, drug);
    if (latin && latin.length >= 4 && !EXACT_MAP.has(latin)) EXACT_MAP.set(latin, drug);
    DRUG_INDEX.push({ drug, rawKey, latin, phon, isCanonical: i === 0 });
  }
}

function scorePair(qLatin: string, qPhon: string, term: IndexedDrugTerm): number {
  if (!qLatin || !term.latin) return 0;
  if (term.latin.length <= 4 || qLatin.length <= 3) {
    return qLatin === term.latin ? 1 : 0;
  }
  if (qLatin === term.latin) return 1;

  const maxLen = Math.max(qLatin.length, term.latin.length);
  const lev = 1 - levenshtein(qLatin, term.latin) / maxLen;

  const maxPhon = Math.max(qPhon.length, term.phon.length);
  const phonLev = maxPhon > 0 ? 1 - levenshtein(qPhon, term.phon) / maxPhon : 0;

  const dice = diceSimilarity(qLatin, term.latin);

  if (qPhon && qPhon === term.phon && qPhon.length >= 5) {
    return Math.min(0.96, Math.max(0.88, 0.55 * lev + 0.45 * phonLev));
  }

  let score = Math.max(lev, 0.55 * lev + 0.30 * phonLev + 0.15 * dice);
  if (qLatin[0] === term.latin[0] && Math.abs(qLatin.length - term.latin.length) <= 2) {
    score = Math.min(0.98, score + 0.03);
  }
  return Math.min(0.99, Math.max(0, score));
}

/** Match a spoken medicine name against the ~150-drug catalog using exact, transliterated, fuzzy & phonetic scoring. */
export function matchDrug(query: string): DrugMatchResult {
  const raw = normRawKey(stripCaseSuffix(cleanToken(query)));
  if (!raw) return { best: null, candidates: [] };

  const exact = EXACT_MAP.get(raw);
  if (exact) {
    return { best: { drug: exact, score: 1 }, candidates: [{ drug: exact, score: 1 }] };
  }

  const qLatin = normLatin(raw);
  const exactLatin = qLatin.length >= 4 ? EXACT_MAP.get(qLatin) : undefined;
  if (exactLatin) {
    return { best: { drug: exactLatin, score: 0.98 }, candidates: [{ drug: exactLatin, score: 0.98 }] };
  }

  const qPhon = phoneticKey(raw);
  const bestByDrug = new Map<string, DrugMatchCandidate>();

  for (const term of DRUG_INDEX) {
    const s = scorePair(qLatin, qPhon, term);
    const prev = bestByDrug.get(term.drug.name);
    if (!prev || s > prev.score) {
      bestByDrug.set(term.drug.name, { drug: term.drug, score: s });
    }
  }

  const ranked = [...bestByDrug.values()].sort((a, b) => b.score - a.score);
  const top = ranked.slice(0, 5);
  return { best: top[0] ?? null, candidates: top };
}

// ============================================================================
// Multilingual lexicons (Tamil script, Tanglish, Kannada, Hindi, English)
// ============================================================================

const ENGLISH_NUMBER_WORDS: Record<string, number> = {
  half: 0.5, '½': 0.5,
  zero: 0,
  one: 1, single: 1, once: 1,
  two: 2, twice: 2, double: 2,
  three: 3, thrice: 3,
  four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, twentyfive: 25, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  hundred: 100, thousand: 1000,
};

const NUMBER_WORDS: Record<string, number> = {
  ...ENGLISH_NUMBER_WORDS,
  // Tamil script
  'அரை': 0.5, 'அர': 0.5,
  'ஒன்னு': 1, 'ஒன்று': 1, 'ஒரு': 1, 'ஒண்ணு': 1, 'ஓர்': 1,
  'ஒன்றரை': 1.5, 'ஒண்ணரை': 1.5,
  'ரெண்டு': 2, 'இரண்டு': 2, 'இரு': 2,
  'மூணு': 3, 'மூன்று': 3, 'மூனு': 3,
  'நாலு': 4, 'நான்கு': 4,
  'அஞ்சு': 5, 'ஐந்து': 5,
  'ஆறு': 6, 'ஏழு': 7, 'ஏலு': 7, 'எட்டு': 8, 'ஒன்பது': 9, 'பத்து': 10,
  'பதினாலு': 14, 'பதினைஞ்சு': 15, 'பதினைந்து': 15, 'இருபது': 20, 'முப்பது': 30,
  // Tanglish
  arai: 0.5, onnu: 1, ondru: 1, oru: 1, onnarai: 1.5,
  rendu: 2, irandu: 2, moonu: 3, moondru: 3, munu: 3,
  naalu: 4, naangu: 4, anju: 5, ainthu: 5, aaru: 6, ezhu: 7, ettu: 8,
  pathu: 10, paththu: 10, padhinanju: 15, irupathu: 20, muppathu: 30,
  // Kannada script + roman
  'ಅರ್ಧ': 0.5, ardha: 0.5,
  'ಒಂದು': 1, ondu: 1, 'ಒಂದೂವರೆ': 1.5,
  'ಎರಡು': 2, eradu: 2,
  'ಮೂರು': 3, mooru: 3, muru: 3,
  'ನಾಲ್ಕು': 4, naalku: 4,
  'ಐದು': 5, aidu: 5,
  'ಆರು': 6, 'ಏಳು': 7, elu: 7, 'ಎಂಟು': 8, 'ಹತ್ತು': 10, hattu: 10,
  'ಹದಿನೈದು': 15, 'ಮೂವತ್ತು': 30,
  // Hindi
  aadha: 0.5, ek: 1, 'एक': 1, do: 2, 'दो': 2, teen: 3, 'तीन': 3,
  chaar: 4, 'चार': 4, paanch: 5, 'पांच': 5, saat: 7, das: 10, pandrah: 15, tees: 30,
};

function parseNumberToken(norm: string): { value: number; isDigit: boolean; isEnglishWord: boolean } | null {
  if (/^\d+(?:\.\d+)?$/.test(norm)) {
    return { value: Number(norm), isDigit: true, isEnglishWord: false };
  }
  const w = NUMBER_WORDS[norm];
  if (w !== undefined) {
    return { value: w, isDigit: false, isEnglishWord: ENGLISH_NUMBER_WORDS[norm] !== undefined };
  }
  return null;
}

/**
 * Parse a spoken English compound number starting at `k` in `slice`, such as:
 *   "five hundred" → 500
 *   "two hundred fifty" / "two fifty" → 250
 *   "six fifty" / "six hundred fifty" → 650
 *   "eight fifty" → 850
 *   "one thousand" → 1000
 *   "twenty five" → 25
 *   "point five" / "zero point five" / "two point five" → 0.5 / 2.5
 */
function parseCompoundEnglishNumber(
  slice: Tok[],
  k: number,
  consumed: Set<number>,
): { value: number; endK: number; isCompound: boolean; isDigit: boolean; isEnglishWord: boolean } | null {
  const t0 = slice[k];
  if (!t0 || t0.suppressed || consumed.has(t0.index)) return null;

  // "point five" → 0.5
  if (t0.norm === 'point' && slice[k + 1] && !slice[k + 1].suppressed && !consumed.has(slice[k + 1].index)) {
    const frac = parseNumberToken(slice[k + 1].norm);
    if (frac && frac.value >= 0 && frac.value < 10) {
      return { value: Number(`0.${frac.value}`), endK: k + 1, isCompound: true, isDigit: false, isEnglishWord: true };
    }
  }

  const first = parseNumberToken(t0.norm);
  if (!first) return null;
  if (first.isDigit || !first.isEnglishWord) {
    return { value: first.value, endK: k, isCompound: false, isDigit: first.isDigit, isEnglishWord: first.isEnglishWord };
  }

  let val = first.value;
  let endK = k;
  let isCompound = false;

  const peek = (idx: number) => (idx < slice.length && !slice[idx].suppressed && !consumed.has(slice[idx].index) ? slice[idx] : null);

  // "<num> point <digit>" (e.g. "two point five" → 2.5, "twelve point five" → 12.5)
  const p1 = peek(endK + 1);
  const p2 = peek(endK + 2);
  if (p1?.norm === 'point' && p2) {
    const frac = parseNumberToken(p2.norm);
    if (frac && frac.value >= 0 && frac.value < 100) {
      return { value: Number(`${val}.${frac.value}`), endK: endK + 2, isCompound: true, isDigit: false, isEnglishWord: true };
    }
  }

  // "<1..9> hundred [and] [<tens/ones>]" (e.g. "five hundred" = 500, "six hundred fifty" = 650)
  if (val >= 1 && val <= 9 && p1?.norm === 'hundred') {
    val *= 100;
    endK = endK + 1;
    isCompound = true;
    let nextIdx = endK + 1;
    if (peek(nextIdx)?.norm === 'and') nextIdx++;
    const rem = peek(nextIdx);
    if (rem) {
      const rNum = parseNumberToken(rem.norm);
      if (rNum && rNum.isEnglishWord && rNum.value > 0 && rNum.value < 100) {
        val += rNum.value;
        endK = nextIdx;
        // e.g. "two hundred twenty five"
        const rem2 = peek(endK + 1);
        if (rNum.value >= 20 && rNum.value % 10 === 0 && rem2) {
          const r2 = parseNumberToken(rem2.norm);
          if (r2 && r2.isEnglishWord && r2.value >= 1 && r2.value <= 9) {
            val += r2.value;
            endK = endK + 1;
          }
        }
      }
    }
    return { value: val, endK, isCompound, isDigit: false, isEnglishWord: true };
  }

  // "<1..9> thousand" (e.g. "one thousand" = 1000)
  if (val >= 1 && val <= 9 && p1?.norm === 'thousand') {
    return { value: val * 1000, endK: endK + 1, isCompound: true, isDigit: false, isEnglishWord: true };
  }

  // Indian clinic shorthand: "six fifty" = 650, "two fifty" = 250, "eight fifty" = 850, "three twenty five" = 325
  if (val >= 1 && val <= 9 && p1) {
    const n1 = parseNumberToken(p1.norm);
    if (n1 && n1.isEnglishWord && n1.value >= 20 && n1.value < 100) {
      val = val * 100 + n1.value;
      endK = endK + 1;
      isCompound = true;
      const n2Tok = peek(endK + 1);
      if (n1.value % 10 === 0 && n2Tok) {
        const n2 = parseNumberToken(n2Tok.norm);
        if (n2 && n2.isEnglishWord && n2.value >= 1 && n2.value <= 9) {
          val += n2.value;
          endK = endK + 1;
        }
      }
      return { value: val, endK, isCompound, isDigit: false, isEnglishWord: true };
    }
  }

  // "<tens> <ones>" (e.g. "twenty five" = 25, "thirty five" = 35)
  if (val >= 20 && val < 100 && val % 10 === 0 && p1) {
    const n1 = parseNumberToken(p1.norm);
    if (n1 && n1.isEnglishWord && n1.value >= 1 && n1.value <= 9) {
      return { value: val + n1.value, endK: endK + 1, isCompound: true, isDigit: false, isEnglishWord: true };
    }
  }

  return { value: val, endK, isCompound, isDigit: false, isEnglishWord: true };
}

const TIMING_WORDS: Record<string, Timing> = {
  // Morning
  morning: 'morning', am: 'morning', breakfast: 'morning',
  'காலை': 'morning', 'காலையில': 'morning', 'காலையில்': 'morning', 'காலையிலே': 'morning', 'கால': 'morning', 'மார்னிங்': 'morning',
  kaalai: 'morning', kaalaiyila: 'morning', kaalaila: 'morning', kalai: 'morning', kalaila: 'morning',
  'ಬೆಳಿಗ್ಗೆ': 'morning', 'ಬೆಳಗ್ಗೆ': 'morning', beligge: 'morning', belagge: 'morning',
  subah: 'morning', savere: 'morning',
  // Afternoon
  afternoon: 'afternoon', noon: 'afternoon', lunch: 'afternoon',
  'மதியம்': 'afternoon', 'மதியானம்': 'afternoon', 'மதியத்துல': 'afternoon', 'பகல்': 'afternoon', 'பகல்ல': 'afternoon',
  madhiyam: 'afternoon', madhiyanam: 'afternoon', mathiyam: 'afternoon', pagal: 'afternoon',
  'ಮಧ್ಯಾಹ್ನ': 'afternoon', madhyahna: 'afternoon', dopahar: 'afternoon',
  // Night
  night: 'night', evening: 'night', bedtime: 'night', dinner: 'night', pm: 'night', hs: 'night', qhs: 'night',
  'ராத்திரி': 'night', 'ராத்திரியில': 'night', 'ராத்திரில': 'night', 'இரவு': 'night', 'இரவில்': 'night', 'இரவுல': 'night',
  'நைட்': 'night', 'நைட்டு': 'night', 'நைட்ல': 'night', 'நைட்டுக்கு': 'night', 'சாயங்காலம்': 'night', 'மாலை': 'night',
  raathiri: 'night', rathiri: 'night', raathri: 'night', iravu: 'night', nightla: 'night',
  'ರಾತ್ರಿ': 'night', 'ಸಂಜೆ': 'night', ratri: 'night', raatri: 'night', sanje: 'night', raat: 'night',
};

const DURATION_UNITS: Record<string, number> = {
  // days
  day: 1, days: 1,
  'நாள்': 1, 'நாட்கள்': 1, 'நாளைக்கு': 1, 'நாளுக்கு': 1, 'நாளில்': 1, 'நாத்துல': 1, 'நாளுக்குத்தான்': 1,
  naal: 1, naatkal: 1, naalaikku: 1,
  'ದಿನ': 1, 'ದಿನಗಳು': 1, 'ದಿನಕ್ಕೆ': 1, dina: 1, din: 1,
  // weeks
  week: 7, weeks: 7, wk: 7, wks: 7,
  'வாரம்': 7, 'வாரங்கள்': 7, 'வாரத்துக்கு': 7, 'வாரத்துல': 7, 'வாரத்தில்': 7,
  vaaram: 7, varam: 7, vaarathula: 7,
  'ವಾರ': 7, 'ವಾರಗಳು': 7, 'ವಾರಕ್ಕೆ': 7, vaara: 7, hafta: 7, hafte: 7,
  // months
  month: 30, months: 30,
  'மாசம்': 30, 'மாதம்': 30, 'மாசத்துக்கு': 30, 'மாதத்துக்கு': 30, 'மாசத்துல': 30, 'மாதத்தில்': 30, 'மாதங்கள்': 30,
  maasam: 30, masam: 30, maadham: 30, maasathula: 30, maasathukku: 30,
  'ತಿಂಗಳು': 30, 'ತಿಂಗಳ': 30, 'ತಿಂಗಳಿಗೆ': 30, tingalu: 30, mahina: 30, mahine: 30,
};

const FREQ_COUNT_UNITS = new Set([
  'time', 'times', 'வாட்டி', 'தடவை', 'வேளை', 'முறை',
  'vaati', 'vaatti', 'thadava', 'thadavai', 'velai', 'murai',
  'ಸಲ', 'ಬಾರಿ', 'sala', 'baari', 'baar',
]);

const FOOD_NOUNS = new Set([
  'food', 'meal', 'meals', 'eating', 'eat', 'breakfast', 'lunch', 'dinner',
  'சாப்பாட்டுக்கு', 'சாப்பாடு', 'சாப்பிடுறதுக்கு', 'சாப்பிடுவதற்கு', 'சாப்பிட்ட', 'சாப்பிட்டதுக்கு', 'வயித்துல', 'வயிற்றில்', 'வயிறு',
  'saapaattukku', 'saapaatukku', 'saapattukku', 'sapattuku', 'saapitta', 'saapadu', 'vayitla', 'vayithula', 'vayiru',
  'ಊಟದ', 'ಊಟಕ್ಕೆ', 'ಊಟ', 'ತಿಂಡಿ', 'ಹೊಟ್ಟೆಯಲ್ಲಿ', 'ಹೊಟ್ಟೆ',
  'ootada', 'ootakke', 'oota', 'tindi', 'hotte',
  'khane', 'khaana', 'pet',
]);

const BEFORE_WORDS = new Set([
  'before', 'empty', 'fasting',
  'முன்னாடி', 'முன்', 'முன்னால்', 'வெறும்',
  'munnadi', 'munnaadi', 'mun', 'verum',
  'ಮೊದಲು', 'ಮುನ್ನ', 'ಖಾಲಿ',
  'modalu', 'khali', 'pehle', 'khaali',
]);

const AFTER_WORDS = new Set([
  'after', 'with',
  'அப்புறம்', 'அப்பறம்', 'அப்புறமா', 'அப்பறமா', 'பின்னாடி', 'பின்னாடியா', 'பின்', 'பிறகு',
  'apram', 'aprom', 'appuram', 'pinnadi', 'pinnaadi', 'piragu',
  'ನಂತರ', 'ಮೇಲೆ', 'ಆಮೇಲೆ',
  'nantara', 'mele', 'baad',
]);

const SINGLE_AFTER_FOOD = new Set([
  'சாப்பிட்டுட்டு', 'சாப்பிட்டவுடன்', 'சாப்பிட்டுவிட்டு', 'saapittu', 'saaptu', 'saappittuttu',
]);

const NEGATION_WORDS = new Set([
  'no', 'nope', 'not', 'actually', 'sorry', 'instead',
  'இல்ல', 'இல்லை', 'வேணாம்', 'வேண்டாம்',
  'illa', 'illai', 'vendaam', 'venam',
  'ಅಲ್ಲ', 'ಬೇಡ', 'alla', 'beda',
  'nahi', 'nahin',
]);

const TABLET_WORDS = new Set([
  'tablet', 'tablets', 'tab', 'tabs', 'pill', 'pills', 'capsule', 'capsules', 'cap', 'dose',
  'மாத்திரை', 'மாத்திரைகள்', 'டேப்லெட்', 'கேப்சூல்',
  'maathirai', 'mathirai', 'mathrai',
  'ಮಾತ್ರೆ', 'ಮಾತ್ರೆಗಳು', 'maatre', 'goli',
]);

const UNIT_WORDS = new Set(['mg', 'mcg', 'ug', 'iu', 'ml', 'gm', 'g']);

const FILLER_WORDS = new Set([
  'ஆ', 'அ', 'ஆங்', 'உம்', 'ஹ்ம்', 'சரி', 'அம்மா', 'அப்பா', 'இந்த', 'அந்த',
  'sari', 'amma', 'appa', 'indha', 'andha', 'ok', 'okay', 'um', 'uh', 'er', 'ah', 'so', 'and', 'then', 'for', 'a', 'the',
  'அதுக்கப்புறம்', 'அதுக்கு', 'அப்புறம்', 'அதாவது', 'எடுத்துக்கணும்', 'எடுத்துக்கோங்க', 'எடுத்துக்க', 'சாப்பிடணும்', 'சாப்பிடுங்க', 'போடுங்க',
]);

const PREFIX_DESCRIPTORS = new Set([
  'bp', 'sugar', 'cholesterol', 'thyroid', 'heart', 'pain', 'fever', 'gas', 'acidity', 'allergy', 'cold', 'cough', 'nerve', 'sleep',
  'சுகர்', 'காய்ச்சல்', 'வலி', 'சளி', 'கேஸ்', 'தைராய்டு',
  'இந்த', 'அந்த', 'indha', 'andha', 'this', 'that', 'the', 'your', 'unga', 'உங்க', 'ಈ', 'ಆ',
  ...TABLET_WORDS,
]);

const FOLLOWUP_CUES = new Set([
  'review', 'followup', 'follow-up', 'revisit', 'checkup', 'check-up', 'check', 'visit',
  'வாங்க', 'வரணும்', 'பாக்கலாம்', 'பார்க்கலாம்', 'திரும்ப', 'காட்டுங்க',
  'vaanga', 'varanum', 'thirumba', 'paarkalam', 'paakalam',
  'ಬನ್ನಿ', 'ತೋರಿಸಿ', 'banni', 'torisi', 'come', 'back', 'next',
]);

// Words that must NEVER be mistaken for a fuzzy drug name
const NON_DRUG_STOP = new Set([
  ...Object.keys(NUMBER_WORDS),
  ...Object.keys(TIMING_WORDS),
  ...Object.keys(DURATION_UNITS),
  ...FREQ_COUNT_UNITS,
  ...FOOD_NOUNS,
  ...BEFORE_WORDS,
  ...AFTER_WORDS,
  ...SINGLE_AFTER_FOOD,
  ...NEGATION_WORDS,
  ...TABLET_WORDS,
  ...UNIT_WORDS,
  ...FILLER_WORDS,
  ...PREFIX_DESCRIPTORS,
  ...FOLLOWUP_CUES,
  'point', 'sir', 'madam', 'or', 'in', 'to', 'of', 'at', 'on', 'take', 'daily', 'regular', 'continue', 'needed', 'when', 'if',
  'test', 'tests', 'டெஸ்ட்', 'பரிசோதனை', 'ಟೆಸ್ಟ್', 'blood', 'urine', 'lipid', 'profile', 'scan', 'xray', 'x-ray', 'ecg', 'echo', 'hba1c', 'tsh', 'cbc', 'ultrasound', 'fasting', 'creatinine',
  'od', 'bd', 'bid', 'tds', 'tid', 'sos', 'prn', 'stat',
  'இருந்தா', 'இருந்தால்', 'irundha', 'irundhal', 'கழிச்சு', 'கழித்து', 'kazhichu', 'ಬಿಟ್ಟು', 'bittu', 'மட்டும்', 'mattum', 'only', 'also', 'plus',
  'saapidanum', 'saapidungaa', 'saapdunga', 'தகொள்ளி', 'ತಗೊಳ್ಳಿ', 'ತೆಗೆದುಕೊಳ್ಳಿ',
]);

// ============================================================================
// Internal token representation
// ============================================================================

interface Tok {
  index: number;
  raw: string;
  clean: string;
  norm: string; // lowercased, case-suffix stripped
  suppressed: boolean;
  sentBreakAfter: boolean;
  hardPeriodAfter: boolean;
  commaAfter: boolean;
}

function buildTokens(rawTokens: string[]): Tok[] {
  return rawTokens.map((raw, index) => {
    const clean = cleanToken(raw);
    const norm = stripCaseSuffix(clean);
    return {
      index,
      raw,
      clean,
      norm,
      suppressed: norm.length === 0,
      sentBreakAfter: hasSentenceBreakAfter(raw),
      hardPeriodAfter: hasHardPeriodAfter(raw),
      commaAfter: hasCommaAfter(raw),
    };
  });
}

// ============================================================================
// Self-correction resolution ("X இல்ல, Y" / "illa" / "no," / "ಅಲ್ಲ")
// ============================================================================

type ModKind = 'duration' | 'timing' | 'food' | 'number' | 'drug' | 'none';

interface SpanTag {
  kind: ModKind;
  start: number;
  end: number;
}

function classifySliceStart(tokens: Tok[], pos: number, dir: 1 | -1): SpanTag | null {
  const t0 = tokens[pos];
  if (!t0 || !t0.norm) return null;

  if (dir === -1) {
    if (DURATION_UNITS[t0.norm]) {
      const prev = tokens[pos - 1];
      if (prev && parseNumberToken(prev.norm)) {
        return { kind: 'duration', start: pos - 1, end: pos };
      }
      return { kind: 'duration', start: pos, end: pos };
    }
    if (BEFORE_WORDS.has(t0.norm) || AFTER_WORDS.has(t0.norm) || SINGLE_AFTER_FOOD.has(t0.norm)) {
      const prev = tokens[pos - 1];
      const start = prev && FOOD_NOUNS.has(prev.norm) ? pos - 1 : pos;
      return { kind: 'food', start, end: pos };
    }
    if (FOOD_NOUNS.has(t0.norm)) {
      const prev = tokens[pos - 1];
      if (prev && (BEFORE_WORDS.has(prev.norm) || AFTER_WORDS.has(prev.norm))) {
        return { kind: 'food', start: pos - 1, end: pos };
      }
    }
    if (TIMING_WORDS[t0.norm]) {
      return { kind: 'timing', start: pos, end: pos };
    }
    if (UNIT_WORDS.has(t0.norm)) {
      const prev = tokens[pos - 1];
      if (prev && parseNumberToken(prev.norm)) {
        return { kind: 'number', start: pos - 1, end: pos };
      }
    }
    if (TABLET_WORDS.has(t0.norm)) {
      const prev = tokens[pos - 1];
      if (prev && parseNumberToken(prev.norm)) {
        return { kind: 'number', start: pos - 1, end: pos };
      }
    }
    if (parseNumberToken(t0.norm) || /^\d+(?:\.\d+)?(mg|mcg|iu)$/i.test(t0.norm)) {
      return { kind: 'number', start: pos, end: pos };
    }
    if (!NON_DRUG_STOP.has(t0.norm)) {
      const m = matchDrug(t0.clean);
      if (m.best && m.best.score >= 0.78) {
        return { kind: 'drug', start: pos, end: pos };
      }
    }
    return null;
  } else {
    const t1 = tokens[pos + 1];
    if (parseNumberToken(t0.norm) && t1 && DURATION_UNITS[t1.norm]) {
      return { kind: 'duration', start: pos, end: pos + 1 };
    }
    if (DURATION_UNITS[t0.norm]) {
      return { kind: 'duration', start: pos, end: pos };
    }
    if (FOOD_NOUNS.has(t0.norm) && t1 && (BEFORE_WORDS.has(t1.norm) || AFTER_WORDS.has(t1.norm))) {
      return { kind: 'food', start: pos, end: pos + 1 };
    }
    if ((BEFORE_WORDS.has(t0.norm) || AFTER_WORDS.has(t0.norm)) && t1 && FOOD_NOUNS.has(t1.norm)) {
      return { kind: 'food', start: pos, end: pos + 1 };
    }
    if (BEFORE_WORDS.has(t0.norm) || AFTER_WORDS.has(t0.norm) || SINGLE_AFTER_FOOD.has(t0.norm)) {
      return { kind: 'food', start: pos, end: pos };
    }
    if (TIMING_WORDS[t0.norm]) {
      return { kind: 'timing', start: pos, end: pos };
    }
    if (parseNumberToken(t0.norm) || /^\d+(?:\.\d+)?(mg|mcg|iu)$/i.test(t0.norm)) {
      const end = t1 && (UNIT_WORDS.has(t1.norm) || TABLET_WORDS.has(t1.norm)) ? pos + 1 : pos;
      return { kind: 'number', start: pos, end };
    }
    if (!NON_DRUG_STOP.has(t0.norm)) {
      const m = matchDrug(t0.clean);
      if (m.best && m.best.score >= 0.78) {
        return { kind: 'drug', start: pos, end: pos };
      }
    }
    return null;
  }
}

function applySelfCorrections(tokens: Tok[]): Set<number> {
  const forcedFoodCue = new Set<number>();

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.suppressed) continue;

    if (t.norm === 'not' && i + 2 < tokens.length) {
      const first = classifySliceStart(tokens, i + 1, 1);
      if (first) {
        const nextIdx = first.end + 1;
        const second = nextIdx < tokens.length ? classifySliceStart(tokens, nextIdx, 1) : null;
        if (second && second.kind === first.kind) {
          t.suppressed = true;
          for (let k = first.start; k <= first.end; k++) tokens[k].suppressed = true;
          if (second.kind === 'food') {
            for (let k = second.start; k <= second.end; k++) forcedFoodCue.add(k);
          }
          continue;
        }
      }
    }

    if (NEGATION_WORDS.has(t.norm) && i > 0 && i + 1 < tokens.length) {
      let bIdx = i - 1;
      while (bIdx >= 0 && tokens[bIdx].suppressed) bIdx--;
      if (bIdx < 0) continue;

      const before = classifySliceStart(tokens, bIdx, -1);
      const after = classifySliceStart(tokens, i + 1, 1);

      if (before && after && before.kind === after.kind) {
        if (before.kind === 'food') {
          for (let k = before.start; k <= before.end; k++) {
            if (!FOOD_NOUNS.has(tokens[k].norm) || FOOD_NOUNS.has(tokens[after.start].norm)) {
              tokens[k].suppressed = true;
            }
          }
          for (let k = after.start; k <= after.end; k++) forcedFoodCue.add(k);
        } else {
          for (let k = before.start; k <= before.end; k++) tokens[k].suppressed = true;
        }
        t.suppressed = true;
      }
    }
  }

  return forcedFoodCue;
}

// ============================================================================
// Drug anchor detection
// ============================================================================

interface DrugAnchor {
  start: number;
  end: number;
  rawName: string;
  matchedName: string;
  matchedDrug: DrugEntry | null;
  score: number;
}

function isLikelyUnknownDrug(tokens: Tok[], idx: number): boolean {
  const t = tokens[idx];
  if (!t || t.suppressed || !t.norm) return false;
  if (NON_DRUG_STOP.has(t.norm)) return false;
  if (parseNumberToken(t.norm)) return false;
  if (/^\d/.test(t.norm)) return false;
  if (t.clean.length < 4) return false;

  const prev = tokens[idx - 1];
  const next = tokens[idx + 1];
  const next2 = tokens[idx + 2];

  if (next && !next.suppressed) {
    if (/^\d+(?:\.\d+)?(mg|mcg|iu)$/i.test(next.norm)) return true;
    const nextNum = parseNumberToken(next.norm);
    if (nextNum?.isDigit && next2 && !next2.suppressed && UNIT_WORDS.has(next2.norm)) return true;
    if (
      nextNum &&
      (nextNum.isDigit || nextNum.isEnglishWord) &&
      next2 &&
      !next2.suppressed &&
      !DURATION_UNITS[next2.norm] &&
      (TIMING_WORDS[next2.norm] || parseNumberToken(next2.norm) || FOOD_NOUNS.has(next2.norm) || BEFORE_WORDS.has(next2.norm) || AFTER_WORDS.has(next2.norm) || TABLET_WORDS.has(next2.norm))
    ) {
      return true;
    }
  }
  if (prev && !prev.suppressed && TABLET_WORDS.has(prev.norm) && /^[A-Z\u0B80-\u0CFF]/.test(t.clean)) {
    return true;
  }
  return false;
}

function detectDrugAnchors(tokens: Tok[]): DrugAnchor[] {
  const candidates: DrugAnchor[] = [];

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].suppressed || !tokens[i].norm) continue;

    let foundWindow: DrugAnchor | null = null;
    for (const len of [3, 2, 1]) {
      if (i + len > tokens.length) continue;
      const slice = tokens.slice(i, i + len);
      if (slice.some((x) => x.suppressed || !x.norm)) continue;
      if (slice.slice(0, -1).some((x) => x.sentBreakAfter || x.commaAfter)) continue;
      if (len === 1 && NON_DRUG_STOP.has(slice[0].norm)) continue;

      const phrase = slice.map((x) => x.clean).join(' ');
      const rawKey = normRawKey(slice.map((x) => x.norm).join(' '));

      if (len > 1) {
        const exact = EXACT_MAP.get(rawKey);
        if (exact) {
          if (rawKey === 'bp tablet' || rawKey === 'sugar tablet') continue;
          foundWindow = {
            start: i,
            end: i + len - 1,
            rawName: phrase,
            matchedName: exact.name,
            matchedDrug: exact,
            score: 1,
          };
          break;
        }
        continue;
      }

      const tok = slice[0];
      if (parseNumberToken(tok.norm)) continue;
      const m = matchDrug(tok.clean);
      if (m.best) {
        const isExact = m.best.score >= 0.98;
        const isStrongFuzzy = m.best.score >= 0.72 && tok.clean.length >= 5;
        if (isExact || isStrongFuzzy) {
          foundWindow = {
            start: i,
            end: i,
            rawName: tok.clean,
            matchedName: m.best.score >= 0.8 ? m.best.drug.name : tok.clean,
            matchedDrug: m.best.score >= 0.65 ? m.best.drug : null,
            score: m.best.score,
          };
          break;
        }
      }
      if (isLikelyUnknownDrug(tokens, i)) {
        foundWindow = {
          start: i,
          end: i,
          rawName: tok.clean,
          matchedName: tok.clean,
          matchedDrug: m.best && m.best.score >= 0.65 ? m.best.drug : null,
          score: m.best?.score ?? 0,
        };
        break;
      }
    }

    if (foundWindow) {
      candidates.push(foundWindow);
      i = foundWindow.end;
    }
  }

  return candidates;
}

// ============================================================================
// Tests & follow-up extraction
// ============================================================================

const KNOWN_TESTS: Array<{ label: string; patterns: RegExp[] }> = [
  { label: 'HbA1c test', patterns: [/\bhba1c\b/i, /\ba1c\b/i, /ஹெச்பிஏ1சி/] },
  { label: 'fasting sugar test', patterns: [/\bfasting\s+(?:blood\s+)?sugar(?:\s+test)?\b/i] },
  { label: 'sugar test', patterns: [/\b(?:blood\s+)?sugar\s+test\b/i, /\bppbs\b/i, /\bfbs\b/i, /\brbs\b/i, /சுகர்\s*டெஸ்ட்/, /சர்க்கரை\s*பரிசோதனை/, /ಶುಗರ್\s*ಟೆಸ್ಟ್/] },
  { label: 'BP check', patterns: [/\bbp\s+(?:check|test)\b/i, /பிபி\s*செக்/] },
  { label: 'lipid profile', patterns: [/\blipid\s+profile\b/i, /\bcholesterol\s+test\b/i, /கொலஸ்ட்ரால்\s*டெஸ்ட்/] },
  { label: 'thyroid test', patterns: [/\bthyroid\s+(?:test|profile)\b/i, /\btsh\b/i, /தைராய்டு\s*டெஸ்ட்/] },
  { label: 'blood test', patterns: [/\bblood\s+test\b/i, /\bcbc\b/i, /ரத்த\s*பரிசோதனை/, /ಬ್ಲಡ್\s*ಟೆಸ್ಟ್/] },
  { label: 'kidney test', patterns: [/\bkidney\s+test\b/i, /\bcreatinine\b/i, /\brft\b/i, /\bkft\b/i] },
  { label: 'liver test', patterns: [/\bliver\s+test\b/i, /\blft\b/i] },
  { label: 'urine test', patterns: [/\burine\s+test\b/i, /யூரின்\s*டெஸ்ட்/] },
  { label: 'ECG', patterns: [/\becg\b/i, /ஈசிஜி/] },
  { label: 'echo', patterns: [/\becho\b/i] },
  { label: 'X-ray', patterns: [/\bx-?ray\b/i, /எக்ஸ்ரே/] },
  { label: 'ultrasound', patterns: [/\bultrasound\b/i, /\busg\b/i] },
];

function isTestStartToken(tokens: Tok[], i: number): boolean {
  const t = tokens[i];
  const t1 = tokens[i + 1];
  if (!t || t.suppressed) return false;
  const two = t1 && !t1.suppressed ? `${t.clean} ${t1.clean}` : t.clean;
  for (const kt of KNOWN_TESTS) {
    if (kt.patterns.some((p) => p.test(t.clean))) return true;
    if (t1 && kt.patterns.some((p) => p.test(two)) && !kt.patterns.some((p) => p.test(t1.clean))) return true;
  }
  if (t1 && !t1.suppressed && /^(test|டெஸ்ட்|ಟೆಸ್ಟ್)$/i.test(t1.norm) && !NON_DRUG_STOP.has(t.norm)) return true;
  return false;
}

function isFollowUpAnchor(tokens: Tok[], i: number): boolean {
  if (isTestStartToken(tokens, i)) return true;
  const t = tokens[i];
  const t1 = tokens[i + 1];
  if (!t || t.suppressed) return false;
  if (t.norm === 'review' || t.norm === 'followup' || t.norm === 'follow-up') return true;
  if (t.norm === 'follow' && t1?.norm === 'up') return true;
  if (t.norm === 'next' && t1 && DURATION_UNITS[t1.norm]) return true;
  if (t.norm === 'come' && t1?.norm === 'back') return true;
  if (t.norm === 'திரும்ப' && t1?.norm === 'வாங்க') return true;
  if ((t.norm === 'அப்புறம்' || t.norm === 'apram') && t1 && (t1.norm === 'வாங்க' || t1.norm === 'vaanga')) return true;
  return false;
}

function extractDurationFromSlice(slice: Tok[]): { days: number; span: SourceSpan; consumed: Set<number> } | null {
  for (let k = 0; k < slice.length; k++) {
    const t = slice[k];
    if (t.suppressed) continue;

    // "next week" / "next week-க்கு" / "next month"
    if (t.norm === 'next' && k + 1 < slice.length && !slice[k + 1].suppressed) {
      const u = DURATION_UNITS[slice[k + 1].norm];
      if (u) {
        return { days: u, span: [t.index, slice[k + 1].index], consumed: new Set([t.index, slice[k + 1].index]) };
      }
    }

    // "<number> <unit>" (e.g., "ஒரு மாசத்துக்கு", "ஒரு மாசம்", "30 நாள்", "5 days", "ಒಂದು ತಿಂಗಳು")
    const num = parseNumberToken(t.norm);
    if (num !== null) {
      let nextIdx = k + 1;
      while (nextIdx < slice.length && slice[nextIdx].suppressed) nextIdx++;
      if (nextIdx < slice.length) {
        const u = DURATION_UNITS[slice[nextIdx].norm];
        if (u) {
          const days = Math.round(num.value * u);
          return {
            days,
            span: [t.index, slice[nextIdx].index],
            consumed: new Set([t.index, slice[nextIdx].index]),
          };
        }
      }
    }

    if (t.norm === 'fortnight') {
      return { days: 14, span: [t.index, t.index], consumed: new Set([t.index]) };
    }
  }
  return null;
}

function extractFollowUp(slice: Tok[], fullTranscript: string): ParsedFollowUpCard {
  const active = slice.filter((t) => !t.suppressed);
  const text = active.map((t) => t.clean).join(' ');
  const tests: string[] = [];
  const testSpans: SourceSpan[] = [];

  for (const kt of KNOWN_TESTS) {
    if (kt.patterns.some((p) => p.test(text))) {
      if (kt.label === 'sugar test' && tests.includes('fasting sugar test')) continue;
      if (!tests.includes(kt.label)) tests.push(kt.label);
    }
  }

  for (let i = 0; i < active.length; i++) {
    const t = active[i];
    const t1 = active[i + 1];
    const two = t1 ? `${t.clean} ${t1.clean}` : t.clean;
    if (KNOWN_TESTS.some((kt) => kt.patterns.some((p) => p.test(t.clean)))) {
      const endIdx = t1 && /^(test|டெஸ்ட்|ಟೆಸ್ಟ್|check|profile)$/i.test(t1.norm) ? t1.index : t.index;
      testSpans.push([t.index, endIdx]);
      if (endIdx !== t.index) i++;
    } else if (t1 && KNOWN_TESTS.some((kt) => kt.patterns.some((p) => p.test(two)))) {
      testSpans.push([t.index, t1.index]);
      i++;
    } else if (t1 && /^(test|டெஸ்ட்|ಟೆಸ್ಟ್)$/i.test(t1.norm) && !NON_DRUG_STOP.has(t.norm)) {
      const generic = `${t.clean} test`;
      if (!tests.some((x) => x.toLowerCase() === generic.toLowerCase())) {
        tests.push(generic);
      }
      testSpans.push([t.index, t1.index]);
      i++;
    }
  }

  const dur = extractDurationFromSlice(slice);
  const followUpInDays: number | null = dur ? dur.days : null;
  const fieldSpans: FollowUpFieldSpans = {};

  if (testSpans.length > 0) {
    // If a single test was repeated due to speech disfluency ("sugar test... sugar test"),
    // pick the clean (last) occurrence for audio clip slicing; otherwise span across distinct tests.
    if (tests.length === 1 && testSpans.length > 1) {
      fieldSpans.tests = testSpans[testSpans.length - 1];
    } else {
      fieldSpans.tests = [testSpans[0][0], testSpans[testSpans.length - 1][1]];
    }
  }
  if (dur) {
    fieldSpans.followUpInDays = dur.span;
  }

  // Trim leading transition word ("அதுக்கப்புறம்") from sourceSpan when followed directly by tests/review
  let trimmedSlice = slice;
  while (trimmedSlice.length > 1 && trimmedSlice[0].norm === 'அதுக்கப்புறம்') {
    trimmedSlice = trimmedSlice.slice(1);
  }

  const sourceSpan: SourceSpan | undefined =
    trimmedSlice.length > 0 ? [trimmedSlice[0].index, trimmedSlice[trimmedSlice.length - 1].index] : undefined;
  const sourceText = trimmedSlice.length > 0 ? trimmedSlice.map((t) => t.raw).join(' ') : fullTranscript;

  return {
    id: 'followup',
    tests,
    followUpInDays,
    sourceText,
    sourceSpan,
    fieldSpans: Object.keys(fieldSpans).length > 0 ? fieldSpans : undefined,
    status: 'unconfirmed',
    issues: [],
  };
}

// ============================================================================
// Per-medicine field extraction
// ============================================================================

const TIMING_ORDER: Timing[] = ['morning', 'afternoon', 'night'];

function parseRegimenCode(norm: string): { timing: Timing[]; dose: number } | null {
  const m = norm.match(/^(\d+(?:\.\d+)?|½)[-–/](\d+(?:\.\d+)?|½)[-–/](\d+(?:\.\d+)?|½)$/);
  if (!m) return null;
  const vals = [m[1], m[2], m[3]].map((x) => (x === '½' ? 0.5 : Number(x)));
  const timing: Timing[] = [];
  let dose = 1;
  vals.forEach((v, idx) => {
    if (v > 0) {
      timing.push(TIMING_ORDER[idx]);
      dose = v;
    }
  });
  return timing.length > 0 ? { timing, dose } : null;
}

export interface ExtractedFields {
  timing: Timing[];
  food: Food | null;
  dose: number | null;
  strengthMg: number | null;
  durationDays: number | null;
  fieldSpans: MedicineFieldSpans;
}

/** Extract timing, food, dose, strength, duration + their token spans from a slice of tokens. */
export function extractMedicineFieldsFromSlice(
  slice: Tok[],
  anchor: DrugAnchor | null,
  forcedFoodCue: Set<number> = new Set(),
): ExtractedFields {
  const consumed = new Set<number>();
  const fieldSpans: MedicineFieldSpans = {};

  if (anchor) {
    fieldSpans.name = [anchor.start, anchor.end];
    for (let idx = anchor.start; idx <= anchor.end; idx++) consumed.add(idx);
  }

  const timingSet = new Set<Timing>();
  const timingIndices: number[] = [];
  let food: Food | null = null;
  let strengthMg: number | null = null;
  let dose: number | null = null;
  let durationDays: number | null = null;

  // 1. Regimen codes (1-0-1, 1-1-1, 0-0-1, etc.)
  for (const t of slice) {
    if (t.suppressed || consumed.has(t.index)) continue;
    const reg = parseRegimenCode(t.norm);
    if (reg) {
      reg.timing.forEach((x) => timingSet.add(x));
      timingIndices.push(t.index);
      dose = reg.dose;
      fieldSpans.dose = [t.index, t.index];
      consumed.add(t.index);
    }
  }

  // 2. Duration ("ரெண்டு வாரம்", "ஒரு மாசம்", "ஒரு மாசத்துக்கு", "30 நாள்", "5 days", "ಒಂದು ತಿಂಗಳು")
  const dur = extractDurationFromSlice(slice.filter((t) => !consumed.has(t.index)));
  if (dur) {
    durationDays = dur.days;
    fieldSpans.durationDays = dur.span;
    dur.consumed.forEach((idx) => consumed.add(idx));
  }

  // 3. Frequency ("OD", "BD", "TDS", "twice a day", "ரெண்டு வாட்டி", "மூணு வாட்டி", "ಎರಡು ಸಲ")
  for (let k = 0; k < slice.length; k++) {
    const t = slice[k];
    if (t.suppressed || consumed.has(t.index)) continue;

    if (t.norm === 'od') {
      if (timingSet.size === 0) timingSet.add('morning');
      timingIndices.push(t.index);
      consumed.add(t.index);
      continue;
    }
    if (t.norm === 'bd' || t.norm === 'bid' || t.norm === 'twice') {
      timingSet.add('morning');
      timingSet.add('night');
      timingIndices.push(t.index);
      consumed.add(t.index);
      if (slice[k + 1]?.norm === 'a' && slice[k + 2]?.norm === 'day') {
        timingIndices.push(slice[k + 2].index);
        consumed.add(slice[k + 1].index);
        consumed.add(slice[k + 2].index);
      } else if (slice[k + 1]?.norm === 'daily') {
        timingIndices.push(slice[k + 1].index);
        consumed.add(slice[k + 1].index);
      }
      continue;
    }
    if (t.norm === 'tds' || t.norm === 'tid' || t.norm === 'thrice') {
      timingSet.add('morning');
      timingSet.add('afternoon');
      timingSet.add('night');
      timingIndices.push(t.index);
      consumed.add(t.index);
      if (slice[k + 1]?.norm === 'a' && slice[k + 2]?.norm === 'day') {
        timingIndices.push(slice[k + 2].index);
        consumed.add(slice[k + 1].index);
        consumed.add(slice[k + 2].index);
      } else if (slice[k + 1]?.norm === 'daily') {
        timingIndices.push(slice[k + 1].index);
        consumed.add(slice[k + 1].index);
      }
      continue;
    }
    if (t.norm === 'once' && (slice[k + 1]?.norm === 'daily' || (slice[k + 1]?.norm === 'a' && slice[k + 2]?.norm === 'day'))) {
      if (timingSet.size === 0) timingSet.add('morning');
      const endK = slice[k + 1]?.norm === 'daily' ? k + 1 : k + 2;
      timingIndices.push(t.index, slice[endK].index);
      for (let j = k; j <= endK; j++) consumed.add(slice[j].index);
      continue;
    }

    const num = parseNumberToken(t.norm);
    if (num !== null && k + 1 < slice.length) {
      const next = slice[k + 1];
      if (!next.suppressed && !consumed.has(next.index) && FREQ_COUNT_UNITS.has(next.norm)) {
        if (num.value === 1 && timingSet.size === 0) timingSet.add('morning');
        else if (num.value === 2) {
          timingSet.add('morning');
          timingSet.add('night');
        } else if (num.value >= 3) {
          timingSet.add('morning');
          timingSet.add('afternoon');
          timingSet.add('night');
        }
        timingIndices.push(t.index, next.index);
        consumed.add(t.index);
        consumed.add(next.index);
      }
    }
  }

  // 4. Explicit timing words
  for (const t of slice) {
    if (t.suppressed || consumed.has(t.index)) continue;
    const slot = TIMING_WORDS[t.norm];
    if (slot) {
      timingSet.add(slot);
      timingIndices.push(t.index);
      consumed.add(t.index);
    }
  }

  if (timingIndices.length > 0) {
    fieldSpans.timing = [Math.min(...timingIndices), Math.max(...timingIndices)];
  }

  // 5. Food ("சாப்பாட்டுக்கு முன்னாடி/அப்புறம்/பின்னாடி", "சாப்பிட்டுட்டு அப்புறம்", "before/after food", "ಊಟದ ಮೊದಲು/ನಂತರ")
  for (let k = 0; k < slice.length; k++) {
    const t = slice[k];
    if (t.suppressed || consumed.has(t.index)) continue;
    const next = slice[k + 1];
    const prev = slice[k - 1];

    // "சாப்பிட்டுட்டு [அப்புறம்|பிறகு|பின்னாடி]"
    if (SINGLE_AFTER_FOOD.has(t.norm)) {
      food = 'after';
      let endIdx = t.index;
      if (next && !next.suppressed && !consumed.has(next.index) && AFTER_WORDS.has(next.norm)) {
        endIdx = next.index;
        consumed.add(next.index);
      }
      fieldSpans.food = [t.index, endIdx];
      consumed.add(t.index);
      continue;
    }
    if (t.norm === 'fasting') {
      food = 'before';
      fieldSpans.food = [t.index, t.index];
      consumed.add(t.index);
      continue;
    }

    if (FOOD_NOUNS.has(t.norm)) {
      let look = k + 1;
      while (look < slice.length && slice[look].suppressed) look++;
      const target = slice[look];
      if (target && !consumed.has(target.index)) {
        if (BEFORE_WORDS.has(target.norm)) {
          food = 'before';
          fieldSpans.food = [t.index, target.index];
          consumed.add(t.index);
          consumed.add(target.index);
          continue;
        }
        if (AFTER_WORDS.has(target.norm)) {
          food = 'after';
          fieldSpans.food = [t.index, target.index];
          consumed.add(t.index);
          consumed.add(target.index);
          continue;
        }
      }
    }

    if (BEFORE_WORDS.has(t.norm) && next && !next.suppressed && FOOD_NOUNS.has(next.norm)) {
      food = 'before';
      fieldSpans.food = [t.index, next.index];
      consumed.add(t.index);
      consumed.add(next.index);
      continue;
    }
    if (AFTER_WORDS.has(t.norm) && next && !next.suppressed && FOOD_NOUNS.has(next.norm)) {
      food = 'after';
      fieldSpans.food = [t.index, next.index];
      consumed.add(t.index);
      consumed.add(next.index);
      continue;
    }

    if (forcedFoodCue.has(t.index)) {
      if (BEFORE_WORDS.has(t.norm)) {
        food = 'before';
        fieldSpans.food = [t.index, t.index];
        consumed.add(t.index);
      } else if (AFTER_WORDS.has(t.norm)) {
        food = 'after';
        fieldSpans.food = [t.index, t.index];
        consumed.add(t.index);
      }
      continue;
    }

    if (
      (t.norm === 'முன்னாடி' || t.norm === 'munnadi' || t.norm === 'munnaadi') &&
      !(prev && DURATION_UNITS[prev.norm])
    ) {
      food = 'before';
      fieldSpans.food = [t.index, t.index];
      consumed.add(t.index);
      continue;
    }
    if (
      (t.norm === 'பின்னாடி' || t.norm === 'pinnadi' || t.norm === 'pinnaadi') &&
      !(next && FOLLOWUP_CUES.has(next.norm))
    ) {
      food = 'after';
      fieldSpans.food = [t.index, t.index];
      consumed.add(t.index);
    }
  }

  // 6. Strength (mg / mcg / IU) — supports digits AND spoken English words ("five", "five hundred", "six fifty")
  for (let k = 0; k < slice.length; k++) {
    const t = slice[k];
    if (t.suppressed || consumed.has(t.index)) continue;

    const attached = t.norm.match(/^(\d+(?:\.\d+)?)(mg|mcg|ug|iu)$/);
    if (attached) {
      strengthMg = Number(attached[1]);
      fieldSpans.strengthMg = [t.index, t.index];
      consumed.add(t.index);
      break;
    }

    const num = parseCompoundEnglishNumber(slice, k, consumed);
    if (num !== null && (num.isDigit || num.isEnglishWord)) {
      let nextK = num.endK + 1;
      while (nextK < slice.length && slice[nextK].suppressed) nextK++;
      const next = slice[nextK];
      if (next && !consumed.has(next.index) && UNIT_WORDS.has(next.norm)) {
        strengthMg = num.value;
        fieldSpans.strengthMg = [t.index, next.index];
        for (let j = k; j <= nextK; j++) consumed.add(slice[j].index);
        break;
      }
    }
  }

  // Bare number right after the drug anchor: e.g. "Amlodipine 5", "Amlodipine five", "Metformin five hundred"
  if (strengthMg === null && anchor) {
    for (let k = 0; k < slice.length; k++) {
      const t = slice[k];
      if (t.suppressed || consumed.has(t.index)) continue;
      if (t.index <= anchor.end) continue;
      const unsuppressedBetween = slice.filter((x) => x.index > anchor.end && x.index < t.index && !x.suppressed).length;
      if (unsuppressedBetween > 1) break;

      const num = parseCompoundEnglishNumber(slice, k, consumed);
      if (num === null) continue;
      const afterNum = slice[num.endK + 1];
      // Never steal "<num> tablet/மாத்திரை" as strength
      if (afterNum && !afterNum.suppressed && TABLET_WORDS.has(afterNum.norm)) continue;

      const matchesCatalogStrength = anchor.matchedDrug?.strengthsMg.includes(num.value) ?? false;
      const acceptAsStrength =
        num.isDigit ||
        num.isCompound ||
        (num.isEnglishWord && (num.value >= 10 || matchesCatalogStrength));

      if (acceptAsStrength) {
        strengthMg = num.value;
        fieldSpans.strengthMg = [t.index, slice[num.endK].index];
        for (let j = k; j <= num.endK; j++) consumed.add(slice[j].index);
        break;
      }
    }
  }

  // 7. Dose (tablets per time)
  if (dose === null) {
    for (let k = 0; k < slice.length; k++) {
      const t = slice[k];
      if (t.suppressed || consumed.has(t.index)) continue;
      const num = parseNumberToken(t.norm);
      if (num !== null && num.value > 0 && num.value <= 20) {
        const next = slice[k + 1];
        if (t.norm === 'ஒரு' && next && !next.suppressed && !TABLET_WORDS.has(next.norm) && !TIMING_WORDS[next.norm]) {
          continue;
        }
        dose = num.value;
        const endIdx = next && !next.suppressed && TABLET_WORDS.has(next.norm) ? next.index : t.index;
        fieldSpans.dose = [t.index, endIdx];
        consumed.add(t.index);
        if (endIdx !== t.index) consumed.add(endIdx);
        break;
      }
    }
  }

  const timing = TIMING_ORDER.filter((x) => timingSet.has(x));
  return { timing, food, dose, strengthMg, durationDays, fieldSpans };
}

// ============================================================================
// Clause segmentation & main parsePlan
// ============================================================================

function trimLeadingFiller(slice: Tok[], anchorStart: number): Tok[] {
  let i = 0;
  while (i < slice.length && slice[i].index < anchorStart) {
    const t = slice[i];
    if (t.suppressed || FILLER_WORDS.has(t.norm)) {
      i++;
      continue;
    }
    break;
  }
  return slice.slice(i);
}

/**
 * Check if a sentence slice contains ONLY filler words + a standalone duration
 * (e.g. "ஆ, ஒரு மாசத்துக்கு." or "ஒரு மாசம்." or "for 30 days."), with no drug or follow-up cue.
 */
function extractSharedDurationSentence(slice: Tok[]): { days: number; span: SourceSpan } | null {
  const active = slice.filter((t) => !t.suppressed && t.norm);
  if (active.length === 0) return null;
  if (active.some((t) => FOLLOWUP_CUES.has(t.norm) || TIMING_WORDS[t.norm])) return null;
  const dur = extractDurationFromSlice(active);
  if (!dur) return null;
  const leftover = active.filter((t) => !dur.consumed.has(t.index) && !FILLER_WORDS.has(t.norm));
  if (leftover.length > 0) return null;
  return { days: dur.days, span: dur.span };
}

/**
 * Parse a doctor's natural mixed-language transcript into structured cards with word-index sourceSpans.
 * Accepts an optional `words` array (e.g. STT word timestamps) so every `sourceSpan` aligns 1-to-1.
 */
export function parsePlan(transcript: string, words?: WordInput[]): ParsedPlan {
  const rawTokens = tokenizeWords(transcript, words);
  if (rawTokens.length === 0) {
    return {
      medicines: [],
      followUp: {
        id: 'followup',
        tests: [],
        followUpInDays: null,
        sourceText: transcript,
        status: 'unconfirmed',
        issues: [],
      },
      tokens: [],
    };
  }

  const tokens = buildTokens(rawTokens);
  const forcedFoodCue = applySelfCorrections(tokens);
  const anchors = detectDrugAnchors(tokens);

  if (anchors.length === 0) {
    const followUp = extractFollowUp(tokens, transcript);
    return normalizePlan({
      medicines: [],
      followUp,
      tokens: rawTokens,
    });
  }

  // Determine where the follow-up section begins (after the last drug anchor)
  const lastAnchorEnd = anchors[anchors.length - 1].end;
  let followUpStart = tokens.length;

  for (let i = lastAnchorEnd + 1; i < tokens.length; i++) {
    if (tokens[i].suppressed) continue;
    if (isFollowUpAnchor(tokens, i)) {
      let start = i;
      if (i > lastAnchorEnd + 1) {
        const prev = tokens[i - 1];
        const prev2 = tokens[i - 2];
        if (
          (tokens[i].norm === 'review' ||
            tokens[i].norm === 'followup' ||
            tokens[i].norm === 'follow-up' ||
            tokens[i].norm === 'வாங்க' ||
            tokens[i].norm === 'vaanga' ||
            tokens[i].norm === 'ಬನ್ನಿ') &&
          prev &&
          !prev.sentBreakAfter &&
          !prev.commaAfter &&
          DURATION_UNITS[prev.norm]
        ) {
          start = prev2 && parseNumberToken(prev2.norm) && !prev2.sentBreakAfter ? i - 2 : i - 1;
        } else if (
          (tokens[i].norm === 'வாங்க' || tokens[i].norm === 'vaanga' || tokens[i].norm === 'ಬನ್ನಿ') &&
          prev &&
          (prev.norm === 'கழிச்சு' || prev.norm === 'கழித்து' || prev.norm === 'ಬಿಟ್ಟು' || prev.norm === 'ನಂತರ')
        ) {
          start = i - 1;
          if (tokens[start - 1] && DURATION_UNITS[tokens[start - 1].norm]) {
            start -= 1;
            if (tokens[start - 1] && parseNumberToken(tokens[start - 1].norm)) start -= 1;
          }
        } else if (prev && prev.norm === 'அதுக்கப்புறம்' && !prev.sentBreakAfter) {
          start = i - 1;
        }
      }
      followUpStart = Math.max(lastAnchorEnd + 1, start);
      break;
    }
  }

  if (followUpStart === tokens.length) {
    for (let i = lastAnchorEnd; i < tokens.length - 1; i++) {
      if (tokens[i].sentBreakAfter) {
        const rem = tokens.slice(i + 1);
        const remText = rem.map((x) => x.clean).join(' ');
        if (
          rem.some((x) => FOLLOWUP_CUES.has(x.norm) || isTestStartToken(tokens, x.index)) ||
          KNOWN_TESTS.some((kt) => kt.patterns.some((p) => p.test(remText)))
        ) {
          followUpStart = i + 1;
          break;
        }
      }
    }
  }

  // Check if there is a standalone shared duration sentence between the last medicine's hard period and followUpStart
  // e.g. "... ஒண்ணு எடுத்துக்கணும். ஆ, ஒரு மாசத்துக்கு. அதுக்கப்புறம் sugar test..."
  let sharedDuration: { days: number; span: SourceSpan } | null = null;
  let medsEnd = followUpStart;

  for (let i = lastAnchorEnd; i < followUpStart - 1; i++) {
    if (tokens[i].hardPeriodAfter) {
      const candidateSlice = tokens.slice(i + 1, followUpStart);
      const sd = extractSharedDurationSentence(candidateSlice);
      if (sd) {
        sharedDuration = sd;
        medsEnd = i + 1;
        break;
      }
    }
  }

  // Segment tokens[0 .. medsEnd - 1] across the drug anchors
  const boundaries: number[] = [0];
  for (let a = 0; a < anchors.length - 1; a++) {
    const curEnd = anchors[a].end;
    const nextStart = anchors[a + 1].start;

    let splitAt = -1;
    for (let i = nextStart - 1; i >= curEnd; i--) {
      if (tokens[i].sentBreakAfter) {
        splitAt = i + 1;
        break;
      }
    }
    if (splitAt === -1) {
      for (let i = nextStart - 1; i >= curEnd; i--) {
        if (tokens[i].commaAfter) {
          splitAt = i + 1;
          break;
        }
      }
    }
    if (splitAt === -1) {
      splitAt = nextStart;
      while (splitAt > curEnd + 1 && PREFIX_DESCRIPTORS.has(tokens[splitAt - 1].norm)) {
        splitAt--;
      }
    }
    boundaries.push(splitAt);
  }
  boundaries.push(medsEnd);

  // Build MedicineCard for each anchor
  const medicines: ParsedMedicineCard[] = anchors.map((anchor, idx) => {
    const rawSlice = tokens.slice(boundaries[idx], boundaries[idx + 1]);
    const slice = trimLeadingFiller(rawSlice, anchor.start);
    const effectiveSlice = slice.length > 0 ? slice : rawSlice;
    const extracted = extractMedicineFieldsFromSlice(effectiveSlice, anchor, forcedFoodCue);

    const fieldSpans: MedicineFieldSpans = { ...extracted.fieldSpans };
    let durationDays = extracted.durationDays;
    if (durationDays === null && sharedDuration) {
      durationDays = sharedDuration.days;
      fieldSpans.durationDays = sharedDuration.span;
    }

    const sourceSpan: SourceSpan = [
      effectiveSlice[0].index,
      effectiveSlice[effectiveSlice.length - 1].index,
    ];
    const sourceText = effectiveSlice.map((t) => t.raw).join(' ');

    return {
      id: `m${idx + 1}`,
      name: anchor.matchedName,
      strengthMg: extracted.strengthMg,
      dose: extracted.dose ?? 1,
      timing: extracted.timing,
      food: extracted.food ?? 'any',
      durationDays,
      sourceText,
      sourceSpan,
      fieldSpans,
      matchScore: anchor.score,
      candidates: [],
      status: 'unconfirmed',
      issues: [],
    };
  });

  const followUpSlice = followUpStart < tokens.length ? tokens.slice(followUpStart) : [];
  const followUp = extractFollowUp(followUpSlice, transcript);

  return normalizePlan({
    medicines,
    followUp,
    tokens: rawTokens,
  });
}

// ============================================================================
// normalizePlan: fuzzy + phonetic drug matching + safety/range validation
// ============================================================================

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Match medicine names against the ~150-drug catalog and compute matchScore, candidates, status, and issues.
 * Rules:
 *  - Fuzzy + phonetic match score < 0.8 → status 'amber' with top-2 candidate drug names.
 *  - Out-of-range dose or daily mg above maxDailyMg → status 'red' with clear safety issue.
 * Preserves any `sourceSpan`, `fieldSpans`, and `tokens` attached by the rule parser or LLM path.
 */
export function normalizePlan<T extends Plan>(plan: T): T {
  const medicines = plan.medicines.map((rawCard) => {
    const card = rawCard as ParsedMedicineCard;
    const match = matchDrug(card.name);
    const best = match.best;
    const score = best ? round2(best.score) : 0;

    const issues: string[] = [];
    let status: CardStatus = card.status === 'confirmed' ? 'confirmed' : 'unconfirmed';
    let name = card.name.trim() || 'Unknown';
    let candidates: string[] = [];

    const matchedDrug: DrugEntry | null = best && best.score >= 0.65 ? best.drug : null;

    if (best && score >= 0.8) {
      name = best.drug.name;
    } else {
      candidates = match.candidates
        .filter((c) => c.score >= 0.2)
        .slice(0, 2)
        .map((c) => c.drug.name);
      if (candidates.length < 2) {
        for (const c of match.candidates) {
          if (!candidates.includes(c.drug.name)) candidates.push(c.drug.name);
          if (candidates.length === 2) break;
        }
      }
      status = 'amber';
      issues.push(
        candidates.length > 0
          ? `Unsure medicine name "${card.name}" — did you mean ${candidates.join(' or ')}?`
          : `Unrecognized medicine name "${card.name}"`,
      );
    }

    const dose = typeof card.dose === 'number' && isFinite(card.dose) ? card.dose : 1;
    const strengthMg =
      typeof card.strengthMg === 'number' && isFinite(card.strengthMg) ? card.strengthMg : null;
    const timing = TIMING_ORDER.filter((t) => card.timing.includes(t));
    const timesPerDay = Math.max(1, timing.length);

    let isRed = false;

    if (dose <= 0 || dose > 6) {
      isRed = true;
      issues.push(`${dose} tablets per dose is outside the usual range`);
    }

    if (strengthMg !== null && strengthMg <= 0) {
      isRed = true;
      issues.push(`Strength ${strengthMg} is not a valid positive dose`);
    }

    if (matchedDrug && strengthMg !== null && strengthMg > 0) {
      const unit = unitOf(matchedDrug.name);
      const dailyTotal = strengthMg * dose * timesPerDay;

      if (matchedDrug.maxDailyMg > 0 && dailyTotal > matchedDrug.maxDailyMg) {
        isRed = true;
        issues.push(
          `${matchedDrug.name} ${dailyTotal} ${unit}/day is above the usual maximum (${matchedDrug.maxDailyMg} ${unit}/day)`,
        );
      } else if (
        matchedDrug.strengthsMg.length > 0 &&
        strengthMg > Math.max(...matchedDrug.strengthsMg) * 2
      ) {
        isRed = true;
        issues.push(
          `${matchedDrug.name} ${strengthMg} ${unit} is above usual tablet strengths (${matchedDrug.strengthsMg.join('/')} ${unit})`,
        );
      }
    }

    if (isRed) {
      status = 'red';
    } else if (status === 'amber') {
      status = 'amber';
    } else if (card.status === 'confirmed' && issues.length === 0) {
      status = 'confirmed';
    } else {
      status = 'unconfirmed';
    }

    const out: ParsedMedicineCard = {
      ...card,
      name,
      strengthMg,
      dose,
      timing,
      matchScore: score,
      candidates,
      status,
      issues,
    };
    return out;
  });

  const followUp: ParsedFollowUpCard = {
    ...(plan.followUp as ParsedFollowUpCard),
    id: 'followup',
    tests: Array.isArray(plan.followUp?.tests) ? plan.followUp.tests : [],
    followUpInDays:
      typeof plan.followUp?.followUpInDays === 'number' && isFinite(plan.followUp.followUpInDays)
        ? plan.followUp.followUpInDays
        : null,
    issues: Array.isArray(plan.followUp?.issues) ? [...plan.followUp.issues] : [],
    status: plan.followUp?.status === 'confirmed' ? 'confirmed' : 'unconfirmed',
  };

  return {
    ...plan,
    medicines,
    followUp,
  };
}

/** Utility: find a token span [start, end] matching a substring inside a whitespace token list. */
export function findSpanForSubstring(tokens: string[], substring: string): SourceSpan | undefined {
  const needle = substring.trim();
  if (!needle || tokens.length === 0) return undefined;
  const needleTokens = needle
    .split(/\s+/)
    .map((t) => cleanToken(t).toLowerCase())
    .filter(Boolean);
  if (needleTokens.length === 0) return undefined;

  const cleanHay = tokens.map((t) => cleanToken(t).toLowerCase());
  for (let i = 0; i <= cleanHay.length - needleTokens.length; i++) {
    let ok = true;
    for (let j = 0; j < needleTokens.length; j++) {
      if (cleanHay[i + j] !== needleTokens[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return [i, i + needleTokens.length - 1];
  }
  return undefined;
}
