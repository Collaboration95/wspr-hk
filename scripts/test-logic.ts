// Comprehensive key-free unit & integration test suite for Sollu's brain modules.
// Run with: npx tsx scripts/test-logic.ts

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { AddressInfo } from 'node:net';

import { answerQuestion } from '../src/shared/answers';
import { interpretConfirmation, readBack } from '../src/shared/confirm';
import { CANONICAL_DRUG_NAMES, DRUGS, drugByName, purposeOf, unitOf } from '../src/shared/drugs';
import {
  buildDoseSchedule,
  checkUnderstanding,
  classifyFollowUp,
  day3Question,
  reminderText,
  TIMING_MIN,
} from '../src/shared/followup';
import { findTerms, GLOSSARY } from '../src/shared/glossary';
import {
  dedupePlan,
  matchDrug,
  normalizePlan,
  parsePlan,
  tokenizeWords,
  type ParsedMedicineCard,
  type ParsedPlan,
  type SourceSpan,
} from '../src/shared/parser';
import { SAMPLE_PLANS } from '../src/shared/samples';
import type { DoseEvent, Patient, Plan, Word } from '../src/shared/types';
import {
  answerWithOpenAI,
  BrainKeyMissingError,
  brainKeySet,
  BrainUpstreamError,
  classifyWithOpenAI,
  createBrainRouter,
  MEDICINE_NAME_ENUM,
  PARSE_JSON_SCHEMA,
  parseWithOpenAI,
} from '../src/server/brain';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0;
const failures: Array<{ name: string; err: unknown }> = [];

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.error(`  ✗ ${name}`);
    console.error(`    ${err instanceof Error ? err.message : String(err)}`);
  }
}

function sliceSpan(tokens: string[], span: SourceSpan | undefined): string {
  assert.ok(span, 'expected defined sourceSpan');
  assert.ok(
    span[0] >= 0 && span[1] >= span[0] && span[1] < tokens.length,
    `span out of bounds: [${span}] vs len ${tokens.length}`,
  );
  return tokens.slice(span[0], span[1] + 1).join(' ');
}

function confirmAll(plan: ParsedPlan): ParsedPlan {
  return {
    ...plan,
    medicines: plan.medicines.map((m) => ({ ...m, status: 'confirmed' as const })),
    followUp: { ...plan.followUp, status: 'confirmed' as const },
  };
}

function loadJson<T>(relPath: string): T {
  return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8')) as T;
}

const LAKSHMI: Patient = { id: 'p1', name: 'Lakshmi', age: 68, lang: 'ta', phone: '+91 98000 12345' };
const SHARMA: Patient = { id: 'p2', name: 'Sharma ji', age: 62, lang: 'hi', phone: '+91 98000 67890' };
const MANJUNATH: Patient = { id: 'p3', name: 'Manjunath', age: 54, lang: 'kn', phone: '+91 98000 54321' };

async function run() {
  console.log('\n1. Drugs catalog (10 primary-care Indian medicines)');

  await test('contains exactly the 10 primary-care drugs with brands, Indic spellings, and ta/hi/kn purposes', () => {
    const expected10 = [
      'Paracetamol',
      'Amlodipine',
      'Metformin',
      'Telmisartan',
      'Atorvastatin',
      'Pantoprazole',
      'Cetirizine',
      'Azithromycin',
      'Amoxicillin',
      'Glimepiride',
    ];
    assert.equal(DRUGS.length, 10);
    assert.deepEqual(CANONICAL_DRUG_NAMES, expected10);
    for (const d of DRUGS) {
      assert.ok(d.strengthsMg.length > 0, `${d.name} must have strengthsMg`);
      assert.ok(d.maxDailyMg > 0, `${d.name} must have maxDailyMg`);
      assert.ok(/[\u0B80-\u0BFF]/.test(d.purposeTa), `${d.name} purposeTa must be Tamil script`);
      assert.ok(/[\u0900-\u097F]/.test(d.purposeHi), `${d.name} purposeHi must be Devanagari`);
      assert.ok(/[\u0C80-\u0CFF]/.test(d.purposeKn), `${d.name} purposeKn must be Kannada script`);
      assert.ok(d.indicSpellings.some((s) => /[\u0B80-\u0BFF]/.test(s)), `${d.name} missing Tamil spelling`);
      assert.ok(d.indicSpellings.some((s) => /[\u0900-\u097F]/.test(s)), `${d.name} missing Devanagari spelling`);
      assert.ok(d.indicSpellings.some((s) => /[\u0C80-\u0CFF]/.test(s)), `${d.name} missing Kannada spelling`);
    }
    assert.equal(unitOf('Metformin'), 'mg');
    assert.ok(drugByName('Amlodipine'));
    assert.ok(purposeOf('Metformin', 'hi')?.includes('शुगर'));
    assert.ok(purposeOf('Telmisartan', 'kn')?.includes('BP'));
  });

  await test('matches Indian brand aliases and Tamil/Devanagari/Kannada spellings, and rejects ordinary Indic words', () => {
    // Brand aliases
    for (const [brand, canonical] of [
      ['Dolo', 'Paracetamol'],
      ['Crocin', 'Paracetamol'],
      ['Calpol', 'Paracetamol'],
      ['Glycomet', 'Metformin'],
      ['Telma', 'Telmisartan'],
      ['Lipitor', 'Atorvastatin'],
      ['Atorva', 'Atorvastatin'],
      ['Pan', 'Pantoprazole'],
      ['Pantocid', 'Pantoprazole'],
      ['Azee', 'Azithromycin'],
      ['Azithral', 'Azithromycin'],
      ['Mox', 'Amoxicillin'],
      ['Amaryl', 'Glimepiride'],
      ['Amlong', 'Amlodipine'],
      ['Stamlo', 'Amlodipine'],
      ['Okacet', 'Cetirizine'],
      ['Cetzine', 'Cetirizine'],
    ]) {
      const m = matchDrug(brand);
      assert.equal(m.best?.drug.name, canonical, `brand ${brand} → ${canonical}`);
      assert.equal(m.best?.score, 1);
    }

    // Indic spellings (Tamil, Devanagari, Kannada)
    assert.equal(matchDrug('பாராசிட்டமால்').best?.drug.name, 'Paracetamol');
    assert.equal(matchDrug('செட்டிரிசின்').best?.drug.name, 'Cetirizine');
    assert.equal(matchDrug('மெட்ஃபார்மின்').best?.drug.name, 'Metformin');
    assert.equal(matchDrug('ஆம்லோடிபின்').best?.drug.name, 'Amlodipine');
    assert.equal(matchDrug('पैरासिटामोल').best?.drug.name, 'Paracetamol');
    assert.equal(matchDrug('मेटफॉर्मिन').best?.drug.name, 'Metformin');
    assert.equal(matchDrug('एम्लोडिपिन').best?.drug.name, 'Amlodipine');
    assert.equal(matchDrug('ಅಮ್ಲೋಡಿಪಿನ್').best?.drug.name, 'Amlodipine');
    assert.equal(matchDrug('ಮೆಟ್ಫಾರ್ಮಿನ್').best?.drug.name, 'Metformin');
    assert.equal(matchDrug('ಮೆಟ್‌ಫಾರ್ಮಿನ್').best?.drug.name, 'Metformin');
    assert.equal(matchDrug('ಟೆಲ್ಮಿಸಾರ್ಟನ್').best?.drug.name, 'Telmisartan');

    // Look-alikes → amber suggesting Glimepiride
    for (const la of ['glyburide', 'glibenclamide']) {
      const m = matchDrug(la);
      assert.equal(m.best?.drug.name, 'Glimepiride');
      assert.equal(m.isLookalike, true);
      assert.ok((m.best?.score ?? 0) >= 0.7 && (m.best?.score ?? 0) < 0.85);
    }

    // Ordinary Indic words MUST NEVER match any drug
    for (const nonDrug of ['நீங்க?', 'பார்த்தே?', 'பார்த்தேன்', 'பாருங்க', 'சரி', 'அம்மா', 'ठीक', 'जी', 'शर्मा', 'ಸರಿ', 'ಸರ್', 'ಬನ್ನಿ']) {
      assert.equal(matchDrug(nonDrug).best, null, `"${nonDrug}" must not match a drug`);
    }
  });

  console.log('\n2. Regression Tests (Screenshot Bug, Duplicates, Lipitor-as-Test, Weak Matches)');

  await test('screenshot regression: "நீங்க?" and "பார்த்தே?" produce zero extra cards', () => {
    const p1 = parsePlan('நீங்க? பார்த்தே? பாருங்க, சரி அம்மா.');
    assert.equal(p1.medicines.length, 0);

    const p2 = parsePlan('நீங்க? பார்த்தே? இந்த BP tablet Amlodipine 5 காலையில ஒண்ணு.');
    assert.equal(p2.medicines.length, 1);
    assert.equal(p2.medicines[0].name, 'Amlodipine');
    assert.equal(p2.medicines[0].strengthMg, 5);
    assert.deepEqual(p2.medicines[0].timing, ['morning']);
  });

  await test('duplicate regression: repeated drug mentions merge into one card keeping most complete fields', () => {
    const p = parsePlan('Amlodipine, Amlodipine five, காலையில ஒண்ணு, ஒரு மாசம்.');
    assert.equal(p.medicines.length, 1);
    assert.equal(p.medicines[0].name, 'Amlodipine');
    assert.equal(p.medicines[0].strengthMg, 5);
    assert.deepEqual(p.medicines[0].timing, ['morning']);
    assert.equal(p.medicines[0].dose, 1);
    assert.equal(p.medicines[0].durationDays, 30);

    // Brand alias + generic mention also merge
    const pBrand = parsePlan('Amlong 5 morning. Amlodipine 5 morning 30 days.');
    assert.equal(pBrand.medicines.length, 1);
    assert.equal(pBrand.medicines[0].name, 'Amlodipine');
    assert.equal(pBrand.medicines[0].durationDays, 30);

    // Morning + night split mentions merge timings
    const pSplit = parsePlan('Metformin 500 morning. Metformin 500 night after food.');
    assert.equal(pSplit.medicines.length, 1);
    assert.deepEqual(pSplit.medicines[0].timing, ['morning', 'night']);
    assert.equal(pSplit.medicines[0].food, 'after');
  });

  await test('"Lipitor test" is a lipid test (not Atorvastatin), while "Lipitor 20 night" stays Atorvastatin', () => {
    const pTest = parsePlan('Telmisartan 40 morning. Lipitor test next week.');
    assert.equal(pTest.medicines.length, 1);
    assert.equal(pTest.medicines[0].name, 'Telmisartan');
    assert.ok(pTest.followUp.tests.some((t) => t.toLowerCase().includes('lipid')));
    assert.equal(pTest.followUp.followUpInDays, 7);

    const pDrug = parsePlan('Lipitor 20 night after food 30 days.');
    assert.equal(pDrug.medicines.length, 1);
    assert.equal(pDrug.medicines[0].name, 'Atorvastatin');
    assert.equal(pDrug.medicines[0].strengthMg, 20);
    assert.deepEqual(pDrug.medicines[0].timing, ['night']);
  });

  await test('drops weak Latin matches instead of creating spurious amber cards', () => {
    const p = parsePlan('Please drink plenty of water, walk daily, sleep well, check again next week.');
    assert.equal(p.medicines.length, 0);
  });

  console.log('\n3. Real Scribe STT Fixtures (scripts/fixtures/stt/*.json)');

  interface SttFixture {
    id: string;
    lang: 'ta' | 'hi' | 'kn';
    text: string;
    words: Word[];
    expected: {
      medicines: Array<{ name: string; strength?: string; times?: string[]; food?: string; days?: number }>;
      days?: number;
      tests?: string[];
      followUpDays?: number;
    };
  }

  await test('fixture kn-hero: Kannada + Indic drug names + shared 30d duration + sugar test', () => {
    const fx = loadJson<SttFixture>('scripts/fixtures/stt/kn-hero.json');
    const p = parsePlan(fx.text, fx.words, fx.lang);
    assert.equal(p.medicines.length, 2);
    assert.equal(p.medicines[0].name, 'Amlodipine');
    assert.equal(p.medicines[0].strengthMg, 5);
    assert.deepEqual(p.medicines[0].timing, ['morning']);
    assert.equal(p.medicines[0].durationDays, 30);

    assert.equal(p.medicines[1].name, 'Metformin');
    assert.equal(p.medicines[1].strengthMg, 500);
    assert.deepEqual(p.medicines[1].timing, ['night']);
    assert.equal(p.medicines[1].food, 'after');
    assert.equal(p.medicines[1].durationDays, 30);

    assert.deepEqual(p.followUp.tests, ['sugar test']);
    assert.equal(p.followUp.followUpInDays, 7);
  });

  await test('fixture ta-chitchat: ordinary Tamil conversation yields 0 medicines', () => {
    const fx = loadJson<SttFixture>('scripts/fixtures/stt/ta-chitchat.json');
    const p = parsePlan(fx.text, fx.words, fx.lang);
    assert.equal(p.medicines.length, 0);
  });

  await test('fixture ta-fever: Tamil-script Paracetamol 650 TDS 3d + Cetirizine 10 night 5d', () => {
    const fx = loadJson<SttFixture>('scripts/fixtures/stt/ta-fever.json');
    const p = parsePlan(fx.text, fx.words, fx.lang);
    assert.equal(p.medicines.length, 2);
    assert.equal(p.medicines[0].name, 'Paracetamol');
    assert.equal(p.medicines[0].strengthMg, 650);
    assert.deepEqual(p.medicines[0].timing, ['morning', 'afternoon', 'night']);
    assert.equal(p.medicines[0].durationDays, 3);

    assert.equal(p.medicines[1].name, 'Cetirizine');
    assert.equal(p.medicines[1].strengthMg, 10);
    assert.deepEqual(p.medicines[1].timing, ['night']);
    assert.equal(p.medicines[1].durationDays, 5);
  });

  await test('fixture ta-fillers: ignores நீங்க / பாருங்க, parses Amlodipine 5 morning + Metformin 500 night after 30d', () => {
    const fx = loadJson<SttFixture>('scripts/fixtures/stt/ta-fillers.json');
    const p = parsePlan(fx.text, fx.words, fx.lang);
    assert.equal(p.medicines.length, 2);
    assert.equal(p.medicines[0].name, 'Amlodipine');
    assert.equal(p.medicines[0].strengthMg, 5);
    assert.deepEqual(p.medicines[0].timing, ['morning']);
    assert.equal(p.medicines[0].durationDays, 30);

    assert.equal(p.medicines[1].name, 'Metformin');
    assert.equal(p.medicines[1].strengthMg, 500);
    assert.deepEqual(p.medicines[1].timing, ['night']);
    assert.equal(p.medicines[1].food, 'after');
    assert.equal(p.medicines[1].durationDays, 30);
  });

  await test('fixture ta-statin: Atorvastatin 20 night + Pantoprazole 40 morning before + Lipitor→lipid test (no dupe)', () => {
    const fx = loadJson<SttFixture>('scripts/fixtures/stt/ta-statin.json');
    const p = parsePlan(fx.text, fx.words, fx.lang);
    assert.equal(p.medicines.length, 2);
    assert.equal(p.medicines[0].name, 'Atorvastatin');
    assert.equal(p.medicines[0].strengthMg, 20);
    assert.deepEqual(p.medicines[0].timing, ['night']);

    assert.equal(p.medicines[1].name, 'Pantoprazole');
    assert.equal(p.medicines[1].strengthMg, 40);
    assert.deepEqual(p.medicines[1].timing, ['morning']);
    assert.equal(p.medicines[1].food, 'before');

    assert.ok(p.followUp.tests.some((t) => t.toLowerCase().includes('lipid')));
    assert.equal(p.followUp.followUpInDays, 7);
  });

  await test('fixture ta-sugar-two: ignores பார்த்தேன், glyburide→amber suggesting Glimepiride + Metformin BD after + 14d review', () => {
    const fx = loadJson<SttFixture>('scripts/fixtures/stt/ta-sugar-two.json');
    const p = parsePlan(fx.text, fx.words, fx.lang);
    assert.equal(p.medicines.length, 2);

    const [first, second] = p.medicines;
    assert.equal(first.status, 'amber');
    assert.equal(first.name.toLowerCase(), 'glyburide');
    assert.ok(first.candidates.includes('Glimepiride'), `expected Glimepiride in candidates, got ${first.candidates}`);
    assert.equal(first.strengthMg, 1);
    assert.deepEqual(first.timing, ['morning']);
    assert.equal(first.food, 'before');

    assert.equal(second.name, 'Metformin');
    assert.equal(second.strengthMg, 500);
    assert.deepEqual(second.timing, ['morning', 'night']);
    assert.equal(second.food, 'after');

    assert.equal(p.followUp.followUpInDays, 14);
  });

  console.log('\n4. Demo Transcripts (scripts/fixtures/transcripts/*-{ta,hi,kn}.json)');

  interface DemoTranscript {
    text: string;
    words: Word[];
    language: string;
  }

  await test('demo ta: doctor-wrapup, patient-question, patient-reply', () => {
    const doc = loadJson<DemoTranscript>('scripts/fixtures/transcripts/doctor-wrapup-ta.json');
    const q = loadJson<DemoTranscript>('scripts/fixtures/transcripts/patient-question-ta.json');
    const r = loadJson<DemoTranscript>('scripts/fixtures/transcripts/patient-reply-ta.json');

    const tokens = doc.words.map((w) => w.text);
    const plan = parsePlan(doc.text, doc.words, 'ta');
    assert.equal(plan.medicines.length, 2);

    const [amlo, met] = plan.medicines;
    assert.equal(amlo.name, 'Amlodipine');
    assert.equal(amlo.strengthMg, 5);
    assert.equal(amlo.dose, 1);
    assert.deepEqual(amlo.timing, ['morning']);
    assert.equal(amlo.durationDays, 30);
    assert.equal(sliceSpan(tokens, amlo.fieldSpans?.name), 'Amlodipine');
    assert.equal(sliceSpan(tokens, amlo.fieldSpans?.strengthMg), 'five');
    assert.equal(sliceSpan(tokens, amlo.fieldSpans?.timing), 'காலையில');

    assert.equal(met.name, 'Metformin');
    assert.equal(met.strengthMg, 500);
    assert.equal(met.dose, 1);
    assert.deepEqual(met.timing, ['night']);
    assert.equal(met.food, 'after');
    assert.equal(met.durationDays, 30);
    assert.equal(sliceSpan(tokens, met.fieldSpans?.food), 'சாப்பிட்டுட்டு அப்புறம்');

    assert.deepEqual(plan.followUp.tests, ['sugar test']);
    assert.equal(plan.followUp.followUpInDays, 7);

    const confirmed = confirmAll(plan);
    const ans = answerQuestion(q.text, confirmed, 'ta');
    assert.equal(ans.kind, 'answer');
    assert.equal(ans.cardId, met.id);
    assert.equal(ans.field, 'food');
    assert.ok(ans.reply.includes('Metformin'));
    assert.ok(ans.reply.includes('சாப்பாட்டுக்கு அப்புறம்'));
    assert.equal(sliceSpan(tokens, ans.sourceSpan), 'சாப்பிட்டுட்டு அப்புறம்');

    const cls = classifyFollowUp(r.text, undefined, 'ta');
    assert.equal(cls.intent, 'problem');
    assert.equal(cls.tookDose, true);
    assert.equal(cls.hasProblem, true);
    assert.deepEqual(cls.intents, ['taken', 'problem']);
    assert.equal(cls.escalate, true);
    assert.equal(cls.symptom, 'dizziness');
  });

  await test('demo hi: doctor-wrapup, patient-question, patient-reply', () => {
    const doc = loadJson<DemoTranscript>('scripts/fixtures/transcripts/doctor-wrapup-hi.json');
    const q = loadJson<DemoTranscript>('scripts/fixtures/transcripts/patient-question-hi.json');
    const r = loadJson<DemoTranscript>('scripts/fixtures/transcripts/patient-reply-hi.json');

    const tokens = doc.words.map((w) => w.text);
    const plan = parsePlan(doc.text, doc.words, 'hi');
    assert.equal(plan.medicines.length, 2);

    const [amlo, met] = plan.medicines;
    assert.equal(amlo.name, 'Amlodipine');
    assert.equal(amlo.strengthMg, 5);
    assert.equal(amlo.dose, 1);
    assert.deepEqual(amlo.timing, ['morning']);
    assert.equal(amlo.durationDays, 30);

    assert.equal(met.name, 'Metformin');
    assert.equal(met.strengthMg, 500);
    assert.equal(met.dose, 1);
    assert.deepEqual(met.timing, ['night']);
    assert.equal(met.food, 'after');
    assert.equal(met.durationDays, 30);
    assert.equal(sliceSpan(tokens, met.fieldSpans?.food), 'खाने के बाद');

    assert.deepEqual(plan.followUp.tests, ['sugar test']);
    assert.equal(plan.followUp.followUpInDays, 7);

    const confirmed = confirmAll(plan);
    const ans = answerQuestion(q.text, confirmed, 'hi');
    assert.equal(ans.kind, 'answer');
    assert.equal(ans.cardId, met.id);
    assert.equal(ans.field, 'food');
    assert.ok(ans.reply.includes('Metformin'));
    assert.ok(ans.reply.includes('खाने के बाद'));
    assert.equal(sliceSpan(tokens, ans.sourceSpan), 'खाने के बाद');

    const cls = classifyFollowUp(r.text, undefined, 'hi');
    assert.equal(cls.intent, 'problem');
    assert.equal(cls.tookDose, true);
    assert.equal(cls.hasProblem, true);
    assert.deepEqual(cls.intents, ['taken', 'problem']);
    assert.equal(cls.escalate, true);
    assert.equal(cls.symptom, 'dizziness');
  });

  await test('demo kn: doctor-wrapup, patient-question, patient-reply', () => {
    const doc = loadJson<DemoTranscript>('scripts/fixtures/transcripts/doctor-wrapup-kn.json');
    const q = loadJson<DemoTranscript>('scripts/fixtures/transcripts/patient-question-kn.json');
    const r = loadJson<DemoTranscript>('scripts/fixtures/transcripts/patient-reply-kn.json');

    const tokens = doc.words.map((w) => w.text);
    const plan = parsePlan(doc.text, doc.words, 'kn');
    assert.equal(plan.medicines.length, 2);

    const [telmi, atorva] = plan.medicines;
    assert.equal(telmi.name, 'Telmisartan');
    assert.equal(telmi.strengthMg, 40);
    assert.equal(telmi.dose, 1);
    assert.deepEqual(telmi.timing, ['morning']);
    assert.equal(telmi.durationDays, 30);

    assert.equal(atorva.name, 'Atorvastatin');
    assert.equal(atorva.strengthMg, 10);
    assert.equal(atorva.dose, 1);
    assert.deepEqual(atorva.timing, ['night']);
    assert.equal(atorva.food, 'after');
    assert.equal(atorva.durationDays, 30);

    assert.deepEqual(plan.followUp.tests, ['lipid test']);
    assert.equal(plan.followUp.followUpInDays, 7);

    const confirmed = confirmAll(plan);
    const ans = answerQuestion(q.text, confirmed, 'kn');
    assert.equal(ans.kind, 'answer');
    assert.equal(ans.cardId, atorva.id);
    assert.equal(ans.field, 'food');
    assert.ok(ans.reply.includes('Atorvastatin'));
    assert.ok(ans.reply.includes('ಊಟದ ನಂತರ'));
    assert.equal(sliceSpan(tokens, ans.sourceSpan), 'ಊಟದ ನಂತರ');

    const cls = classifyFollowUp(r.text, undefined, 'kn');
    assert.equal(cls.intent, 'problem');
    assert.equal(cls.tookDose, true);
    assert.equal(cls.hasProblem, true);
    assert.deepEqual(cls.intents, ['taken', 'problem']);
    assert.equal(cls.escalate, true);
    assert.equal(cls.symptom, 'dizziness');
  });

  console.log('\n5. Rule Parser: Self-Corrections, Hindi, Kannada, Tanglish, Samples');

  await test('handles timing, food, strength, drug, Tanglish, Hindi & Kannada self-corrections', () => {
    const pTiming = parsePlan('Amlodipine 5 morning இல்ல, night-ல ஒன்னு');
    assert.deepEqual(pTiming.medicines[0].timing, ['night']);

    const pFood = parsePlan('Metformin 500 சாப்பாட்டுக்கு முன்னாடி இல்ல, அப்புறம்');
    assert.equal(pFood.medicines[0].food, 'after');

    const pStrength = parsePlan('Metformin 500 no, 850 night 1');
    assert.equal(pStrength.medicines[0].strengthMg, 850);

    const pTanglish = parsePlan('Metformin 500 night-la, rendu vaaram illa, oru maasam');
    assert.equal(pTanglish.medicines[0].durationDays, 30);

    const pDrug = parsePlan('Telmisartan இல்ல, Amlodipine 5 காலையில ஒன்னு');
    assert.equal(pDrug.medicines.length, 1);
    assert.equal(pDrug.medicines[0].name, 'Amlodipine');

    const pKn = parsePlan('Metformin 500 ರಾತ್ರಿ ಎರಡು ವಾರ ಅಲ್ಲ, ಒಂದು ತಿಂಗಳು');
    assert.equal(pKn.medicines[0].durationDays, 30);

    const pHi = parsePlan('Pantoprazole 40 सुबह खाने से पहले एक, 5 दिन। Paracetamol 650 दोपहर दो, एक हफ्ता। लिपिड टेस्ट अगले हफ्ते।');
    assert.equal(pHi.medicines.length, 2);
    assert.equal(pHi.medicines[0].name, 'Pantoprazole');
    assert.deepEqual(pHi.medicines[0].timing, ['morning']);
    assert.equal(pHi.medicines[0].food, 'before');
    assert.equal(pHi.medicines[0].dose, 1);
    assert.equal(pHi.medicines[0].durationDays, 5);
    assert.equal(pHi.medicines[1].name, 'Paracetamol');
    assert.deepEqual(pHi.medicines[1].timing, ['afternoon']);
    assert.equal(pHi.medicines[1].dose, 2);
    assert.equal(pHi.medicines[1].durationDays, 7);
    assert.deepEqual(pHi.followUp.tests, ['lipid test']);
    assert.equal(pHi.followUp.followUpInDays, 7);
  });

  await test('parses all SAMPLE_PLANS cleanly', () => {
    assert.ok(SAMPLE_PLANS.length >= 5);
    for (const s of SAMPLE_PLANS) {
      const p = parsePlan(s);
      assert.ok(p.medicines.length >= 2, `sample should have >= 2 medicines: ${s}`);
      for (const m of p.medicines) {
        assert.ok(m.sourceSpan, `missing sourceSpan on ${m.name}`);
        assert.ok(m.matchScore >= 0.85, `expected clean drug match for ${m.name}`);
      }
    }
  });

  console.log('\n6. Normalizer: Amber Near-Miss & Red Safety Flags');

  await test('flags close Latin near-miss as amber with candidates from the 10 drugs', () => {
    const rawPlan: Plan = {
      medicines: [
        {
          id: 'm1',
          name: 'Metforz',
          strengthMg: 500,
          dose: 1,
          timing: ['night'],
          food: 'after',
          durationDays: 14,
          sourceText: 'Metforz 500 night',
          matchScore: 0,
          candidates: [],
          status: 'unconfirmed',
          issues: [],
        },
      ],
      followUp: { id: 'followup', tests: [], followUpInDays: null, sourceText: '', status: 'unconfirmed', issues: [] },
    };
    const norm = normalizePlan(rawPlan);
    assert.equal(norm.medicines[0].status, 'amber');
    assert.ok(norm.medicines[0].matchScore >= 0.7 && norm.medicines[0].matchScore < 0.85);
    assert.ok(norm.medicines[0].candidates.includes('Metformin'));
    for (const c of norm.medicines[0].candidates) {
      assert.ok(CANONICAL_DRUG_NAMES.includes(c), `candidate "${c}" must be in the 10-drug catalog`);
    }
  });

  await test('flags out-of-range dose/strength as red', () => {
    const highMg = parsePlan('Metformin 5000 night 1');
    assert.equal(highMg.medicines[0].status, 'red');
    assert.ok(highMg.medicines[0].issues.some((i) => i.includes('above')));

    const highAmlo = parsePlan('Amlodipine 50 morning 1');
    assert.equal(highAmlo.medicines[0].status, 'red');

    const highTablets = parsePlan('Paracetamol 650 10 tablets morning');
    assert.equal(highTablets.medicines[0].status, 'red');
  });

  console.log('\n7. Doctor Confirm & Spoken Fixes');

  await test('readBack and interpretConfirmation handle ta/hi/kn confirm, candidate pick, and spoken fix', () => {
    const plan = parsePlan('Metformin 500 night 1');
    const med = plan.medicines[0];
    assert.ok(readBack(med).includes('Metformin'));

    assert.deepEqual(interpretConfirmation('சரி', med), { action: 'confirm' });
    assert.deepEqual(interpretConfirmation('ठीक है', med), { action: 'confirm' });
    assert.deepEqual(interpretConfirmation('Correct', med), { action: 'confirm' });

    const fix = interpretConfirmation('Metformin twice a day', med);
    assert.equal(fix.action, 'update');
    if (fix.action === 'update') {
      assert.deepEqual((fix.patch as Partial<ParsedMedicineCard>).timing, ['morning', 'night']);
    }

    const amberCard: ParsedMedicineCard = {
      ...med,
      status: 'amber',
      candidates: ['Amlodipine', 'Telmisartan'],
    };
    assert.deepEqual(interpretConfirmation('first', amberCard), { action: 'pick', index: 0 });
    assert.deepEqual(interpretConfirmation('ரெண்டு', amberCard), { action: 'pick', index: 1 });
    assert.deepEqual(interpretConfirmation('Telmisartan', amberCard), { action: 'pick', index: 1 });
  });

  console.log('\n8. Patient Q&A & Follow-Up (ta / hi / kn + 108 Red Flags)');

  await test('refuses unconfirmed cards and triggers 108 emergencies across ta/hi/kn/en', () => {
    const docTa = loadJson<DemoTranscript>('scripts/fixtures/transcripts/doctor-wrapup-ta.json');
    const unconfirmed = parsePlan(docTa.text, docTa.words, 'ta');
    const ref = answerQuestion('Night tablet சாப்பாட்டுக்கு முன்னாடியா அப்புறமா?', unconfirmed);
    assert.equal(ref.kind, 'refer');

    const confirmed = confirmAll(unconfirmed);
    for (const q of [
      'chest pain right now',
      'நெஞ்சு வலி இருக்கு',
      'மூச்சு விட கஷ்டம்',
      'unconscious ஆகிட்டாங்க',
      'ಎದೆ ನೋವು ಇದೆ',
      'सीने में दर्द हो रहा है',
      'सांस फूलना शुरू हो गया',
      'मरीज बेहोश हो गया',
    ]) {
      const ans = answerQuestion(q, confirmed);
      assert.equal(ans.kind, 'emergency', `expected emergency for "${q}"`);
      assert.ok(ans.reply.includes('108'), `expected 108 in reply for "${q}"`);
      assert.equal(ans.emergencyNumber, '108');

      const cls = classifyFollowUp(q);
      assert.equal(cls.intent, 'problem', `expected problem for "${q}"`);
      assert.equal(cls.emergency, true, `expected emergency flag for "${q}"`);
      assert.ok(cls.reply.includes('108'), `expected 108 in followup reply for "${q}"`);
    }
  });

  await test('handles Hindi/Tamil/Kannada follow-up replies, reminders, and understanding check', () => {
    const docHi = loadJson<DemoTranscript>('scripts/fixtures/transcripts/doctor-wrapup-hi.json');
    const planHi = confirmAll(parsePlan(docHi.text, docHi.words, 'hi'));
    const doses = buildDoseSchedule(planHi, 10 * 60 + 30);
    const nightDose = doses.find((d) => d.medicineName === 'Metformin' && d.timing === 'night')!;
    assert.ok(nightDose);

    assert.equal(
      reminderText(nightDose, LAKSHMI, planHi),
      '☾ Night tablet நேரம் · Metformin · சாப்பாட்டுக்கு அப்புறம் · சாப்டீங்களா?',
    );
    assert.ok(reminderText(nightDose, SHARMA, planHi).includes('रात tablet का समय') && reminderText(nightDose, SHARMA, planHi).includes('खाने के बाद'));
    assert.ok(reminderText(nightDose, MANJUNATH, planHi).includes('ರಾತ್ರಿ ಮಾತ್ರೆ ಸಮಯ'));

    assert.equal(classifyFollowUp('ले ली').intent, 'taken');
    assert.equal(classifyFollowUp('ले ली').tookDose, true);
    assert.equal(classifyFollowUp('बाद में लूंगी').intent, 'not_yet');
    assert.equal(classifyFollowUp('भूल गई').intent, 'skipped');
    assert.equal(classifyFollowUp('चक्कर आ रहा है').symptom, 'dizziness');
    assert.equal(classifyFollowUp('ले ली पर थोड़ा चक्कर').tookDose, true);
    assert.equal(classifyFollowUp('ले ली पर थोड़ा चक्कर').hasProblem, true);
    assert.equal(classifyFollowUp('ले ली पर थोड़ा चक्कर').symptom, 'dizziness');

    assert.equal(classifyFollowUp('சாப்டேன்').intent, 'taken');
    assert.equal(classifyFollowUp('அப்புறம் சாப்பிடுறேன்').intent, 'not_yet');
    assert.equal(classifyFollowUp('மறந்துட்டேன்').intent, 'skipped');
    assert.equal(classifyFollowUp('தலைசுத்துது').intent, 'problem');

    assert.ok(day3Question(planHi).includes('Metformin'));
    assert.equal(checkUnderstanding('खाने के बाद', planHi).ok, true);
    assert.equal(checkUnderstanding('खाने से पहले', planHi).ok, false);
  });

  console.log('\n9. Glossary');

  await test('has ~30+ Tamil-script terms and boundary-safe findTerms', () => {
    const keys = Object.keys(GLOSSARY);
    assert.ok(keys.length >= 28);
    for (const k of keys) {
      assert.ok(/[\u0B80-\u0BFF]/.test(GLOSSARY[k]), `glossary "${k}" must be Tamil script`);
    }
    assert.deepEqual(findTerms('Indha BP tablet and HbA1c sugar test with food'), ['BP tablet', 'HbA1c', 'sugar test']);
    assert.deepEqual(findTerms('Take 1 tablet OD after food'), ['OD']);
  });

  console.log('\n10. Server Brain (OpenAI required: key not set → 503, OpenAI error → 502, red-flag safety layer, 10-drug enum, dedupe)');

  const KEY = (k: string) => (k === 'OPENAI_API_KEY' ? 'sk-test-placeholder' : undefined);
  const NO_KEY = () => undefined;
  const mustNotFetch: typeof fetch = async () => {
    throw new Error('must not call OpenAI');
  };

  await test('no OPENAI_API_KEY → BrainKeyMissingError from parse, classify and answer, with no network call', async () => {
    assert.equal(brainKeySet({ getEnv: NO_KEY }), false);
    assert.equal(brainKeySet({ getEnv: KEY }), true);
    const opts = { fetchImpl: mustNotFetch, getEnv: NO_KEY };
    await assert.rejects(parseWithOpenAI('Amlodipine 5 morning', undefined, opts), BrainKeyMissingError);
    await assert.rejects(classifyWithOpenAI('சாப்டேன்', undefined, opts), BrainKeyMissingError);
    await assert.rejects(answerWithOpenAI('night tablet?', parsePlan(SAMPLE_PLANS[0]), opts), BrainKeyMissingError);
  });

  await test('OpenAI structured output enforces 10-drug + unknown enum, turns unknown+heardName into amber, and dedupes', async () => {
    const nameProp = PARSE_JSON_SCHEMA.schema.properties.medicines.items.properties.name;
    assert.deepEqual(nameProp.enum, [...MEDICINE_NAME_ENUM]);
    assert.equal(nameProp.enum.length, 11); // 10 drugs + 'unknown'
    assert.ok(nameProp.enum.includes('unknown'));

    let seenBody: any = null;
    const mockFetch: typeof fetch = async (_url, init) => {
      seenBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  medicines: [
                    {
                      name: 'Amlodipine',
                      heardName: null,
                      strengthMg: null,
                      dose: 1,
                      timing: [],
                      food: 'any',
                      durationDays: null,
                      sourceText: 'Amlodipine,',
                      sourceSpan: [0, 0],
                      fieldSpans: { name: [0, 0], strengthMg: null, dose: null, timing: null, food: null, durationDays: null },
                    },
                    {
                      name: 'Amlodipine',
                      heardName: null,
                      strengthMg: 5,
                      dose: 1,
                      timing: ['morning'],
                      food: 'any',
                      durationDays: 30,
                      sourceText: 'Amlodipine 5 morning',
                      sourceSpan: [1, 3],
                      fieldSpans: { name: [1, 1], strengthMg: [2, 2], dose: null, timing: [3, 3], food: null, durationDays: null },
                    },
                    {
                      name: 'unknown',
                      heardName: 'glyburide',
                      strengthMg: 1,
                      dose: 1,
                      timing: ['morning'],
                      food: 'before',
                      durationDays: 30,
                      sourceText: 'glyburide 1 morning before food',
                      sourceSpan: [4, 8],
                      fieldSpans: { name: [4, 4], strengthMg: [5, 5], dose: null, timing: [6, 6], food: [7, 8], durationDays: null },
                    },
                  ],
                  followUp: {
                    tests: ['sugar test'],
                    followUpInDays: 7,
                    sourceText: 'sugar test next week',
                    sourceSpan: [9, 12],
                    fieldSpans: { tests: [9, 10], followUpInDays: [11, 12] },
                  },
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const parsed = await parseWithOpenAI(
      'Amlodipine, Amlodipine 5 morning glyburide 1 morning before food sugar test next week',
      undefined,
      {
        fetchImpl: mockFetch,
        getEnv: (k) => (k === 'OPENAI_API_KEY' ? 'sk-test-placeholder' : undefined),
      },
      'ta',
    );
    assert.equal(parsed.provider, 'openai');
    assert.equal(seenBody.response_format.json_schema.strict, true);
    assert.equal(parsed.medicines.length, 2); // Amlodipine deduped!
    assert.equal(parsed.medicines[0].name, 'Amlodipine');
    assert.equal(parsed.medicines[0].strengthMg, 5);
    assert.deepEqual(parsed.medicines[0].timing, ['morning']);

    assert.equal(parsed.medicines[1].name, 'glyburide');
    assert.equal(parsed.medicines[1].status, 'amber');
    assert.ok(parsed.medicines[1].candidates.includes('Glimepiride'));
  });

  await test('OpenAI HTTP error or timeout → BrainUpstreamError (no rules stand-in) across parse, classify, answer', async () => {
    const failingFetch: typeof fetch = async () => new Response('upstream error', { status: 502 });
    const timeoutFetch: typeof fetch = async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    };
    const docHi = loadJson<DemoTranscript>('scripts/fixtures/transcripts/doctor-wrapup-hi.json');
    for (const fetchImpl of [failingFetch, timeoutFetch]) {
      const opts = { fetchImpl, getEnv: KEY };
      await assert.rejects(parseWithOpenAI(docHi.text, docHi.words, opts, 'hi'), BrainUpstreamError);
      await assert.rejects(classifyWithOpenAI('Tablet रात को ले ली पर थोड़ा चक्कर आ रहा है।', undefined, opts, 'hi'), BrainUpstreamError);
      const confirmed = confirmAll(parsePlan(docHi.text, docHi.words, 'hi'));
      await assert.rejects(
        answerWithOpenAI('Night वाली tablet खाने से पहले लेनी है या बाद में?', confirmed, opts, 'hi'),
        BrainUpstreamError,
      );
    }
  });

  await test('red flags get 108 from the deterministic safety layer, before and without OpenAI', async () => {
    const opts = { fetchImpl: mustNotFetch, getEnv: KEY };
    const c = await classifyWithOpenAI('நெஞ்சு வலிக்குது, மூச்சு விட முடியல', undefined, opts, 'ta');
    assert.equal(c.provider, 'safety');
    assert.equal(c.emergency, true);
    const a = await answerWithOpenAI('chest pain after the tablet', confirmAll(parsePlan(SAMPLE_PLANS[0])), opts, 'ta');
    assert.equal(a.provider, 'safety');
    assert.equal(a.kind, 'emergency');
  });

  await test('Express router: 503 "key not set" without OPENAI_API_KEY, 502 on an OpenAI error, 400 on a bad body', async () => {
    const listen = async (router: ReturnType<typeof createBrainRouter>) => {
      const app = express();
      app.use('/api', router);
      const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api` };
    };
    const post = (url: string, body: unknown) =>
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const docHi = loadJson<DemoTranscript>('scripts/fixtures/transcripts/doctor-wrapup-hi.json');
    const plan = confirmAll(parsePlan(docHi.text, docHi.words, 'hi'));

    const noKey = await listen(createBrainRouter({ getEnv: NO_KEY, fetchImpl: mustNotFetch }));
    try {
      for (const [path, body] of [
        ['parse', { transcript: docHi.text, words: docHi.words, lang: 'hi' }],
        ['classify', { words: 'ले ली', lang: 'hi' }],
        ['answer', { question: 'Night वाली tablet?', plan, lang: 'hi' }],
      ] as const) {
        const r = await post(`${noKey.base}/${path}`, body);
        assert.equal(r.status, 503, `/${path} without a key`);
        assert.deepEqual(await r.json(), { error: 'key not set', missing: ['OPENAI_API_KEY'] });
      }
    } finally {
      await new Promise<void>((resolve) => noKey.server.close(() => resolve()));
    }

    const down = await listen(
      createBrainRouter({ getEnv: KEY, fetchImpl: async () => new Response('upstream error', { status: 500 }) }),
    );
    try {
      const r = await post(`${down.base}/parse`, { transcript: docHi.text, words: docHi.words, lang: 'hi' });
      assert.equal(r.status, 502);
      assert.equal(((await r.json()) as { error: string }).error, "couldn't read that");
      const bad = await post(`${down.base}/parse`, { transcript: '' });
      assert.equal(bad.status, 400);
    } finally {
      await new Promise<void>((resolve) => down.server.close(() => resolve()));
    }
  });

  // Verify dedupePlan standalone export
  await test('dedupePlan merges duplicate cards cleanly', () => {
    const dupPlan: Plan = {
      medicines: [
        {
          id: 'm1',
          name: 'Amlodipine',
          strengthMg: null,
          dose: 1,
          timing: [],
          food: 'any',
          durationDays: null,
          sourceText: 'Amlodipine,',
          matchScore: 1,
          candidates: [],
          status: 'unconfirmed',
          issues: [],
        },
        {
          id: 'm2',
          name: 'Amlodipine',
          strengthMg: 5,
          dose: 1,
          timing: ['morning'],
          food: 'any',
          durationDays: 30,
          sourceText: 'Amlodipine 5 morning',
          matchScore: 1,
          candidates: [],
          status: 'unconfirmed',
          issues: [],
        },
      ],
      followUp: { id: 'followup', tests: [], followUpInDays: null, sourceText: '', status: 'unconfirmed', issues: [] },
    };
    const merged = dedupePlan(dupPlan);
    assert.equal(merged.medicines.length, 1);
    assert.equal(merged.medicines[0].strengthMg, 5);
    assert.deepEqual(merged.medicines[0].timing, ['morning']);
    assert.equal(merged.medicines[0].durationDays, 30);
  });

  console.log(`\nResult: ${passed} passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

run();
