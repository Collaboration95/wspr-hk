// Comprehensive unit & integration assertion suite for Sollu's brain modules.
// Run with: npx tsx scripts/test-logic.ts

import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';

import { answerQuestion } from '../src/shared/answers';
import { interpretConfirmation, readBack } from '../src/shared/confirm';
import { DRUGS, drugByName, unitOf } from '../src/shared/drugs';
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
  matchDrug,
  normalizePlan,
  parsePlan,
  tokenizeWords,
  type ParsedMedicineCard,
  type ParsedPlan,
  type SourceSpan,
} from '../src/shared/parser';
import { SAMPLE_PLANS } from '../src/shared/samples';
import type { DoseEvent, Patient, Plan } from '../src/shared/types';
import {
  answerWithFallback,
  classifyWithFallback,
  createBrainRouter,
  isOpenAiBrainEnabled,
  PARSE_JSON_SCHEMA,
  parseWithFallback,
} from '../src/server/brain';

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
  assert.ok(span[0] >= 0 && span[1] >= span[0] && span[1] < tokens.length, `span out of bounds: [${span}] vs len ${tokens.length}`);
  return tokens.slice(span[0], span[1] + 1).join(' ');
}

function confirmAll(plan: ParsedPlan): ParsedPlan {
  return {
    ...plan,
    medicines: plan.medicines.map((m) => ({ ...m, status: 'confirmed' as const })),
    followUp: { ...plan.followUp, status: 'confirmed' as const },
  };
}

const LAKSHMI: Patient = { id: 'p1', name: 'Lakshmi', age: 68, lang: 'ta', phone: '+91 98000 12345' };
const MANJUNATH: Patient = { id: 'p2', name: 'Manjunath', age: 65, lang: 'kn' as Patient['lang'], phone: '+91 98000 54321' };

async function run() {
  console.log('\n1. Drugs catalog');

  await test('has >=150 unique outpatient drugs with Tamil-script purposeTa', () => {
    assert.ok(DRUGS.length >= 150, `expected >=150 drugs, got ${DRUGS.length}`);
    const names = new Set(DRUGS.map((d) => d.name.toLowerCase()));
    assert.equal(names.size, DRUGS.length, 'duplicate drug names detected');
    for (const d of DRUGS) {
      assert.ok(/[\u0B80-\u0BFF]/.test(d.purposeTa), `purposeTa for ${d.name} must contain Tamil script: "${d.purposeTa}"`);
    }
    assert.equal(unitOf('Metformin'), 'mg');
    assert.equal(unitOf('Levothyroxine'), 'mcg');
    assert.equal(unitOf('Vitamin D3'), 'IU');
    assert.ok(drugByName('Amlodipine'));
  });

  await test('matches Tamil and Kannada transliterated drug names', () => {
    assert.equal(matchDrug('மெட்ஃபார்மின்').best?.drug.name, 'Metformin');
    assert.equal(matchDrug('மெட்ஃபார்மின்').best?.score, 1);
    assert.equal(matchDrug('ஆம்லோடிபின்').best?.drug.name, 'Amlodipine');
    assert.equal(matchDrug('பாராசிட்டமால்').best?.drug.name, 'Paracetamol');
    assert.equal(matchDrug('ಮೆಟ್‌ಫಾರ್ಮಿನ್').best?.drug.name, 'Metformin');
    assert.equal(matchDrug('ಆಮ್ಲೋಡಿಪಿನ್').best?.drug.name, 'Amlodipine');
    // Phonetic / slight spelling variation in Tamil script not explicitly listed
    const phonetic = matchDrug('அடோர்வாஸ்டாடின்');
    assert.equal(phonetic.best?.drug.name, 'Atorvastatin');
    assert.ok((phonetic.best?.score ?? 0) >= 0.85);
  });

  console.log('\n2. Real Scribe Demo Clips (Lead update)');

  const REAL_DOCTOR_TRANSCRIPT =
    'சரி அம்மா, இந்த BP tablet Amlodipine five காலையில ஒண்ணு, Metformin five hundred night-ல சாப்பிட்டுட்டு அப்புறம் ஒண்ணு எடுத்துக்கணும். ஆ, ஒரு மாசத்துக்கு. அதுக்கப்புறம் sugar test... sugar test next week-க்கு எடுத்துக்கணும்.';

  await test('parses real Scribe doctor clip exactly (English number words, ஒண்ணு, shared 30d duration, disfluencies, -க்கு suffix)', () => {
    const tokens = tokenizeWords(REAL_DOCTOR_TRANSCRIPT);
    const wordsWithTiming = tokens.map((text, i) => ({ text, start: i * 0.4, end: (i + 1) * 0.4 }));
    const plan = parsePlan(REAL_DOCTOR_TRANSCRIPT, wordsWithTiming);

    assert.equal(plan.medicines.length, 2);

    const [amlo, met] = plan.medicines;
    assert.equal(amlo.name, 'Amlodipine');
    assert.equal(amlo.strengthMg, 5);
    assert.equal(amlo.dose, 1);
    assert.deepEqual(amlo.timing, ['morning']);
    assert.equal(amlo.durationDays, 30);
    assert.equal(amlo.status, 'unconfirmed');
    assert.equal(sliceSpan(tokens, amlo.fieldSpans?.name), 'Amlodipine');
    assert.equal(sliceSpan(tokens, amlo.fieldSpans?.strengthMg), 'five');
    assert.equal(sliceSpan(tokens, amlo.fieldSpans?.timing), 'காலையில');
    assert.equal(sliceSpan(tokens, amlo.fieldSpans?.dose), 'ஒண்ணு,');
    assert.equal(sliceSpan(tokens, amlo.fieldSpans?.durationDays), 'ஒரு மாசத்துக்கு.');

    assert.equal(met.name, 'Metformin');
    assert.equal(met.strengthMg, 500);
    assert.equal(met.dose, 1);
    assert.deepEqual(met.timing, ['night']);
    assert.equal(met.food, 'after');
    assert.equal(met.durationDays, 30);
    assert.equal(met.status, 'unconfirmed');
    assert.equal(sliceSpan(tokens, met.fieldSpans?.name), 'Metformin');
    assert.equal(sliceSpan(tokens, met.fieldSpans?.strengthMg), 'five hundred');
    assert.equal(sliceSpan(tokens, met.fieldSpans?.timing), 'night-ல');
    assert.equal(sliceSpan(tokens, met.fieldSpans?.food), 'சாப்பிட்டுட்டு அப்புறம்');
    assert.equal(sliceSpan(tokens, met.fieldSpans?.durationDays), 'ஒரு மாசத்துக்கு.');

    assert.deepEqual(plan.followUp.tests, ['sugar test']);
    assert.equal(plan.followUp.followUpInDays, 7);
    assert.equal(sliceSpan(tokens, plan.followUp.fieldSpans?.tests), 'sugar test');
    assert.equal(sliceSpan(tokens, plan.followUp.fieldSpans?.followUpInDays), 'next week-க்கு');
  });

  await test('answers real Scribe patient question from confirmed Metformin card + sourceSpan', () => {
    const plan = confirmAll(parsePlan(REAL_DOCTOR_TRANSCRIPT));
    const tokens = plan.tokens!;
    const ans = answerQuestion('அ... night tablet சாப்பாட்டுக்கு முன்னாடியா இல்லை அப்புறமா?', plan);

    assert.equal(ans.kind, 'answer');
    assert.equal(ans.cardId, plan.medicines[1].id);
    assert.equal(ans.field, 'food');
    assert.ok(ans.reply.includes('Metformin'));
    assert.ok(ans.reply.includes('சாப்பாட்டுக்கு அப்புறம்'));
    assert.equal(sliceSpan(tokens, ans.sourceSpan), 'சாப்பிட்டுட்டு அப்புறம்');
  });

  await test('classifies real Scribe patient reply (சாப்பிட்டேன் + nightக்கு + தலை சுத்துது) as taken + problem + escalate', () => {
    const dose: DoseEvent = {
      id: 'm2_0_night',
      medicineId: 'm2',
      medicineName: 'Metformin',
      day: 0,
      timing: 'night',
      at: TIMING_MIN.night,
      status: 'asked',
    };
    const res = classifyFollowUp('இந்த tablet சாப்பிட்டேன் nightக்கு. ஆனா கொஞ்சம் தலை சுத்துது', dose);
    assert.equal(res.intent, 'problem');
    assert.equal(res.tookDose, true);
    assert.equal(res.hasProblem, true);
    assert.deepEqual(res.intents, ['taken', 'problem']);
    assert.equal(res.escalate, true);
    assert.equal(res.severity, 'flag');
    assert.equal(res.symptom, 'dizziness');
    assert.ok(res.reply.includes('Dr. Priya'));
  });

  console.log('\n3. Rule Parser, Self-Corrections, Samples, Kannada & Spans');

  await test('parses design hero sample with self-correction ("ரெண்டு வாரம் இல்ல, ஒரு மாசம்") and exact spans', () => {
    const text =
      'சரி அம்மா, இந்த BP tablet Amlodipine 5 காலையில ஒன்னு… Metformin 500 night-ல சாப்பாட்டுக்கு அப்புறம், ரெண்டு வாரம் இல்ல, ஒரு மாசம். Sugar test next week.';
    const tokens = tokenizeWords(text);
    const plan = parsePlan(text);

    assert.equal(plan.medicines.length, 2);
    assert.equal(plan.medicines[0].name, 'Amlodipine');
    assert.equal(plan.medicines[0].strengthMg, 5);
    assert.equal(plan.medicines[0].dose, 1);
    assert.deepEqual(plan.medicines[0].timing, ['morning']);
    assert.equal(sliceSpan(tokens, plan.medicines[0].fieldSpans?.name), 'Amlodipine');

    assert.equal(plan.medicines[1].name, 'Metformin');
    assert.equal(plan.medicines[1].strengthMg, 500);
    assert.deepEqual(plan.medicines[1].timing, ['night']);
    assert.equal(plan.medicines[1].food, 'after');
    assert.equal(plan.medicines[1].durationDays, 30);
    assert.equal(sliceSpan(tokens, plan.medicines[1].fieldSpans?.durationDays), 'ஒரு மாசம்.');
    assert.equal(sliceSpan(tokens, plan.medicines[1].fieldSpans?.food), 'சாப்பாட்டுக்கு அப்புறம்,');

    assert.deepEqual(plan.followUp.tests, ['sugar test']);
    assert.equal(plan.followUp.followUpInDays, 7);
    assert.equal(sliceSpan(tokens, plan.followUp.fieldSpans?.tests), 'Sugar test');
    assert.equal(sliceSpan(tokens, plan.followUp.fieldSpans?.followUpInDays), 'next week.');
  });

  await test('handles timing, food, strength, drug, Tanglish & Kannada self-corrections', () => {
    const pTiming = parsePlan('Amlodipine 5 morning இல்ல, night-ல ஒன்னு');
    assert.deepEqual(pTiming.medicines[0].timing, ['night']);

    const pFood = parsePlan('Metformin 500 சாப்பாட்டுக்கு முன்னாடி இல்ல, அப்புறம்');
    assert.equal(pFood.medicines[0].food, 'after');

    const pStrength = parsePlan('Metformin 500 no, 850 night 1');
    assert.equal(pStrength.medicines[0].strengthMg, 850);

    const pTanglish = parsePlan('Metformin 500 night-la, rendu vaaram illa, oru maasam');
    assert.equal(pTanglish.medicines[0].durationDays, 30);

    const pDrug = parsePlan('Atenolol இல்ல, Amlodipine 5 காலையில ஒன்னு');
    assert.equal(pDrug.medicines.length, 1);
    assert.equal(pDrug.medicines[0].name, 'Amlodipine');

    const pKn = parsePlan('Metformin 500 ರಾತ್ರಿ ಎರಡು ವಾರ ಅಲ್ಲ, ಒಂದು ತಿಂಗಳು');
    assert.equal(pKn.medicines[0].durationDays, 30);
  });

  await test('parses all SAMPLE_PLANS cleanly', () => {
    assert.ok(SAMPLE_PLANS.length >= 4);
    for (const s of SAMPLE_PLANS) {
      const p = parsePlan(s);
      assert.ok(p.medicines.length >= 2, `sample should have >= 2 medicines: ${s}`);
      for (const m of p.medicines) {
        assert.ok(m.sourceSpan, `missing sourceSpan on ${m.name}`);
        assert.ok(m.matchScore >= 0.8, `expected clean drug match for ${m.name}`);
      }
    }
    const sample2 = parsePlan(SAMPLE_PLANS[1]);
    assert.equal(sample2.medicines[0].name, 'Glimepiride');
    assert.equal(sample2.medicines[0].strengthMg, 1);
    assert.equal(sample2.medicines[0].food, 'before');
    assert.equal(sample2.medicines[1].name, 'Atorvastatin');
    assert.equal(sample2.medicines[1].durationDays, 30);
    assert.deepEqual(sample2.followUp.tests, ['HbA1c test']);
    assert.equal(sample2.followUp.followUpInDays, 30);

    const sample3 = parsePlan(SAMPLE_PLANS[2]);
    assert.equal(sample3.medicines[0].name, 'Paracetamol');
    assert.equal(sample3.medicines[0].strengthMg, 650);
    assert.equal(sample3.medicines[0].dose, 1); // மூணு வாட்டி = 3 times/day, NOT 3 tablets at once
    assert.deepEqual(sample3.medicines[0].timing, ['morning', 'afternoon', 'night']);
    assert.equal(sample3.medicines[0].durationDays, 3);
    assert.equal(sample3.medicines[1].name, 'Cetirizine');
    assert.equal(sample3.medicines[1].durationDays, 5);
  });

  await test('parses Kannada + English, Tanglish, Tamil-script drugs, BD/TDS/OD & Hindi numbers', () => {
    const kn = parsePlan(
      'ಬೆಳಿಗ್ಗೆ Amlodipine 5 ಒಂದು, ರಾತ್ರಿ Metformin 500 ಊಟದ ನಂತರ, ಒಂದು ತಿಂಗಳು. Sugar test next week, ಒಂದು ವಾರ ಬಿಟ್ಟು ಬನ್ನಿ.',
    );
    assert.equal(kn.medicines.length, 2);
    assert.equal(kn.medicines[0].name, 'Amlodipine');
    assert.deepEqual(kn.medicines[0].timing, ['morning']);
    assert.equal(kn.medicines[0].dose, 1);
    assert.equal(kn.medicines[1].name, 'Metformin');
    assert.deepEqual(kn.medicines[1].timing, ['night']);
    assert.equal(kn.medicines[1].food, 'after');
    assert.equal(kn.medicines[1].durationDays, 30);
    assert.deepEqual(kn.followUp.tests, ['sugar test']);
    assert.equal(kn.followUp.followUpInDays, 7);

    const tanglish = parsePlan(
      'Indha BP tablet Amlodipine 5 kaalaiyila onnu, Metformin 500 night-la saapaattukku apram, rendu vaaram. Sugar test next week, apram vaanga.',
    );
    assert.equal(tanglish.medicines[0].name, 'Amlodipine');
    assert.equal(tanglish.medicines[1].food, 'after');
    assert.equal(tanglish.medicines[1].durationDays, 14);
    assert.deepEqual(tanglish.followUp.tests, ['sugar test']);
    assert.equal(tanglish.followUp.followUpInDays, 7);

    const taDrugs = parsePlan('மெட்ஃபார்மின் 500 ராத்திரி சாப்பாட்டுக்கு அப்புறம், அம்லோடிபின் 5 காலையில ஒன்னு');
    assert.equal(taDrugs.medicines.length, 2);
    assert.equal(taDrugs.medicines[0].name, 'Metformin');
    assert.equal(taDrugs.medicines[1].name, 'Amlodipine');

    const freq = parsePlan('Amoxicillin 500 TDS 5 days. Pantoprazole 40 OD before food. Metformin 500 BD.');
    assert.deepEqual(freq.medicines[0].timing, ['morning', 'afternoon', 'night']);
    assert.deepEqual(freq.medicines[1].timing, ['morning']);
    assert.equal(freq.medicines[1].food, 'before');
    assert.deepEqual(freq.medicines[2].timing, ['morning', 'night']);

    const taFreq = parsePlan('Metformin 500 ரெண்டு வாட்டி சாப்பாட்டுக்கு அப்புறம்');
    assert.deepEqual(taFreq.medicines[0].timing, ['morning', 'night']);

    const hi = parsePlan('Paracetamol 500 ek morning, Azithromycin 500 do night');
    assert.equal(hi.medicines[0].dose, 1);
    assert.equal(hi.medicines[1].dose, 2);
  });

  console.log('\n4. Normalizer: Fuzzy/Phonetic Match → Amber & Out-of-Range → Red');

  await test('flags unsure medicine name (< 0.8) as amber with top-2 candidates', () => {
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
    assert.ok(norm.medicines[0].matchScore < 0.8);
    assert.equal(norm.medicines[0].candidates.length, 2);
    assert.ok(norm.medicines[0].candidates.includes('Metformin'));
    assert.ok(norm.medicines[0].issues.length > 0);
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

  console.log('\n5. Doctor Confirm & Spoken Fixes');

  await test('readBack and interpretConfirmation handle confirm, candidate pick, and spoken fix', () => {
    const plan = parsePlan('Metformin 500 night 1');
    const med = plan.medicines[0];
    assert.ok(readBack(med).includes('Metformin'));

    assert.deepEqual(interpretConfirmation('சரி', med), { action: 'confirm' });
    assert.deepEqual(interpretConfirmation('Correct', med), { action: 'confirm' });

    const fix = interpretConfirmation('Metformin twice a day', med);
    assert.equal(fix.action, 'update');
    if (fix.action === 'update') {
      assert.deepEqual((fix.patch as Partial<ParsedMedicineCard>).timing, ['morning', 'night']);
    }

    const durFix = interpretConfirmation('ஒரு மாசம்', med);
    assert.equal(durFix.action, 'update');
    if (durFix.action === 'update') {
      assert.equal((durFix.patch as Partial<ParsedMedicineCard>).durationDays, 30);
    }

    const amberCard: ParsedMedicineCard = {
      ...med,
      status: 'amber',
      candidates: ['Amlodipine', 'Atenolol'],
    };
    assert.deepEqual(interpretConfirmation('first', amberCard), { action: 'pick', index: 0 });
    assert.deepEqual(interpretConfirmation('ரெண்டு', amberCard), { action: 'pick', index: 1 });
    assert.deepEqual(interpretConfirmation('Atenolol', amberCard), { action: 'pick', index: 1 });
  });

  console.log('\n6. Patient Q&A (Confirmed-only, sourceSpan, Refer & 108 Emergency)');

  await test('refuses to answer from unconfirmed cards', () => {
    const unconfirmed = parsePlan(REAL_DOCTOR_TRANSCRIPT);
    const ans = answerQuestion('Night tablet சாப்பாட்டுக்கு முன்னாடியா அப்புறமா?', unconfirmed);
    assert.equal(ans.kind, 'refer');
    assert.ok(ans.reply.includes('Clinic-க்கு call பண்ணுங்க'));
  });

  await test('answers confirmed timing, duration, tests, and refers unlisted drugs / clinical changes', () => {
    const plan = confirmAll(parsePlan(REAL_DOCTOR_TRANSCRIPT));
    const tokens = plan.tokens!;

    const morningAns = answerQuestion('காலையில எந்த மாத்திரை?', plan);
    assert.equal(morningAns.kind, 'answer');
    assert.equal(morningAns.cardId, 'm1');
    assert.ok(morningAns.reply.includes('Amlodipine'));
    assert.ok(morningAns.sourceSpan);

    const testAns = answerQuestion('என்ன test எடுக்கணும்?', plan);
    assert.equal(testAns.kind, 'answer');
    assert.equal(testAns.cardId, 'followup');
    assert.equal(sliceSpan(tokens, testAns.sourceSpan), 'sugar test');

    const unlisted = answerQuestion('Paracetamol சாப்பிடலாமா?', plan);
    assert.equal(unlisted.kind, 'refer');
    assert.ok(unlisted.reply.includes('Clinic-க்கு call பண்ணுங்க'));

    const doubleDose = answerQuestion('மறந்துட்டேன், ரெண்டு போடலாமா?', plan);
    assert.equal(doubleDose.kind, 'refer');
    assert.ok(doubleDose.reply.includes('Clinic-க்கு call பண்ணுங்க'));
  });

  await test('triggers 108 emergency for chest pain, breathing trouble, unconsciousness', () => {
    const plan = confirmAll(parsePlan(REAL_DOCTOR_TRANSCRIPT));
    for (const q of ['chest pain right now', 'நெஞ்சு வலி இருக்கு', 'மூச்சு விட கஷ்டம்', 'unconscious ஆகிட்டாங்க', 'ಎದೆ ನೋವು ಇದೆ']) {
      const ans = answerQuestion(q, plan);
      assert.equal(ans.kind, 'emergency', `expected emergency for "${q}"`);
      assert.ok(ans.reply.includes('108'), `expected 108 in reply for "${q}"`);
      assert.equal(ans.emergencyNumber, '108');
    }
  });

  console.log('\n7. Follow-up Reminders & Classifier');

  await test('formats Tamil-script and Kannada reminderText and schedules doses', () => {
    const plan = confirmAll(parsePlan(REAL_DOCTOR_TRANSCRIPT));
    const doses = buildDoseSchedule(plan, 10 * 60 + 30);
    assert.ok(doses.length > 0);
    const nightDose = doses.find((d) => d.medicineName === 'Metformin' && d.timing === 'night')!;
    assert.ok(nightDose);

    const taRem = reminderText(nightDose, LAKSHMI, plan);
    assert.equal(taRem, '☾ Night tablet நேரம் · Metformin · சாப்பாட்டுக்கு அப்புறம் · சாப்டீங்களா?');

    const knRem = reminderText(nightDose, MANJUNATH, plan);
    assert.ok(knRem.includes('ರಾತ್ರಿ ಮಾತ್ರೆ ಸಮಯ') && knRem.includes('ಊಟದ ನಂತರ') && knRem.includes('ತಗೊಂಡ್ರಾ?'));
  });

  await test('classifies all follow-up intents, spelling variants, mixed taken+problem, and emergencies', () => {
    assert.equal(classifyFollowUp('சாப்டேன்').intent, 'taken');
    assert.ok(classifyFollowUp('சாப்டேன்').reply.includes('நன்றி அம்மா 🙏'));
    assert.equal(classifyFollowUp('சாப்பிட்டேன்').intent, 'taken');
    assert.equal(classifyFollowUp('தಗೊಂಡೆ'.replace('த', 'ತ')).intent, 'taken');

    assert.equal(classifyFollowUp('அப்புறம் சாப்பிடுறேன்').intent, 'not_yet');
    assert.equal(classifyFollowUp('அப்புறம்').intent, 'not_yet');

    assert.equal(classifyFollowUp('மறந்துட்டேன்').intent, 'skipped');
    assert.equal(classifyFollowUp('மறந்துட்டேன்').escalate, false);

    const dizzy1 = classifyFollowUp('தல சுத்துது');
    assert.equal(dizzy1.intent, 'problem');
    assert.equal(dizzy1.escalate, true);
    assert.ok(dizzy1.reply.includes('Dr. Priya-க்கு சொல்லிட்டோம்'));

    const vomit = classifyFollowUp('வாந்தி வருது');
    assert.equal(vomit.intent, 'problem');
    assert.equal(vomit.escalate, true);

    const faint = classifyFollowUp('மயக்கம் வருது');
    assert.equal(faint.intent, 'problem');
    assert.equal(faint.escalate, true);
    assert.equal(faint.emergency, true);
    assert.ok(faint.reply.includes('108'));

    const chest = classifyFollowUp('நெஞ்சு வலி');
    assert.equal(chest.intent, 'problem');
    assert.equal(chest.escalate, true);
    assert.equal(chest.emergency, true);
    assert.ok(chest.reply.includes('108'));

    const mixed = classifyFollowUp('சாப்டேன், ஆனா கொஞ்சம் தல சுத்துது');
    assert.equal(mixed.intent, 'problem');
    assert.equal(mixed.tookDose, true);
    assert.equal(mixed.hasProblem, true);
    assert.equal(mixed.escalate, true);
    assert.ok(mixed.reply.includes('Dr. Priya-க்கு சொல்லிட்டோம்'));

    // Spelling variants: சாப்ட்டேன், அப்பறம், மறந்திட்டேன், தலைசுத்துது (no space)
    assert.equal(classifyFollowUp('சாப்ட்டேன்').intent, 'taken');
    assert.equal(classifyFollowUp('அப்பறம்').intent, 'not_yet');
    assert.equal(classifyFollowUp('மறந்திட்டேன்').intent, 'skipped');
    assert.equal(classifyFollowUp('தலைசுத்துது').intent, 'problem');
    assert.equal(classifyFollowUp('தலைசுத்துது').escalate, true);

    const plan = confirmAll(parsePlan(REAL_DOCTOR_TRANSCRIPT));
    assert.ok(day3Question(plan).includes('Metformin'));
    assert.equal(checkUnderstanding('சாப்பாட்டுக்கு அப்புறம்', plan).ok, true);
    assert.equal(checkUnderstanding('சாப்பாட்டுக்கு முன்னாடி', plan).ok, false);
  });

  console.log('\n8. Glossary');

  await test('has ~30+ Tamil-script terms and boundary-safe findTerms', () => {
    const keys = Object.keys(GLOSSARY);
    assert.ok(keys.length >= 28, `expected ~30 terms, got ${keys.length}`);
    for (const k of keys) {
      assert.ok(/[\u0B80-\u0BFF]/.test(GLOSSARY[k]), `glossary "${k}" must be Tamil script`);
    }
    const found = findTerms('Indha BP tablet and HbA1c sugar test with food');
    assert.deepEqual(found, ['BP tablet', 'HbA1c', 'sugar test']);
    // Ensure "OD" does NOT match inside "food" or "good"
    assert.ok(!found.includes('OD'));
    assert.deepEqual(findTerms('Take 1 tablet OD after food'), ['OD']);
  });

  console.log('\n9. Server Brain Router (rules default + OpenAI structured outputs + fallback)');

  await test('defaults to rule-based path even when OPENAI_API_KEY is set without BRAIN=openai', async () => {
    let fetchCalled = false;
    const mockFetch: typeof fetch = async () => {
      fetchCalled = true;
      throw new Error('should not call OpenAI when BRAIN !== openai');
    };
    const getEnv = (k: string) => (k === 'OPENAI_API_KEY' ? 'sk-test-never-printed' : undefined);
    assert.equal(isOpenAiBrainEnabled({ getEnv }), false);

    const parsed = await parseWithFallback(REAL_DOCTOR_TRANSCRIPT, undefined, { fetchImpl: mockFetch, getEnv });
    assert.equal(parsed.provider, 'rules');
    assert.equal(parsed.medicines.length, 2);
    assert.equal(fetchCalled, false);
  });

  await test('uses OpenAI structured outputs when BRAIN=openai + OPENAI_API_KEY, then runs normalizePlan', async () => {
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
                      name: 'Metphormin', // should be normalized to Metformin!
                      strengthMg: 500,
                      dose: 1,
                      timing: ['night'],
                      food: 'after',
                      durationDays: 30,
                      sourceText: 'Metformin 500 night-ல',
                      sourceSpan: [0, 2],
                      fieldSpans: {
                        name: [0, 0],
                        strengthMg: [1, 1],
                        dose: null,
                        timing: [2, 2],
                        food: null,
                        durationDays: null,
                      },
                    },
                  ],
                  followUp: {
                    tests: ['sugar test'],
                    followUpInDays: 7,
                    sourceText: 'sugar test next week',
                    sourceSpan: [3, 6],
                    fieldSpans: { tests: [3, 4], followUpInDays: [5, 6] },
                  },
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const getEnv = (k: string) => {
      if (k === 'BRAIN') return 'openai';
      if (k === 'OPENAI_API_KEY') return 'sk-test-placeholder';
      return undefined;
    };

    const parsed = await parseWithFallback('Metformin 500 night-ல sugar test next week', undefined, {
      fetchImpl: mockFetch,
      getEnv,
    });
    assert.equal(parsed.provider, 'openai');
    assert.equal(seenBody.model, 'gpt-5-mini');
    assert.equal(seenBody.response_format.type, 'json_schema');
    assert.equal(seenBody.response_format.json_schema.name, PARSE_JSON_SCHEMA.name);
    assert.equal(seenBody.response_format.json_schema.strict, true);
    assert.equal(parsed.medicines[0].name, 'Metformin'); // normalized!
    assert.ok(parsed.medicines[0].matchScore >= 0.8);
  });

  await test('falls back cleanly to rules on OpenAI HTTP error / network error across parse, classify, answer', async () => {
    const failingFetch: typeof fetch = async () => new Response('upstream error', { status: 502 });
    const getEnv = (k: string) => {
      if (k === 'BRAIN') return 'openai';
      if (k === 'OPENAI_API_KEY') return 'sk-test-placeholder';
      return undefined;
    };

    const parsed = await parseWithFallback(REAL_DOCTOR_TRANSCRIPT, undefined, { fetchImpl: failingFetch, getEnv });
    assert.equal(parsed.provider, 'rules');
    assert.equal(parsed.medicines.length, 2);

    const classified = await classifyWithFallback('சாப்டேன், ஆனா கொஞ்சம் தல சுத்துது', undefined, {
      fetchImpl: failingFetch,
      getEnv,
    });
    assert.equal(classified.provider, 'rules');
    assert.equal(classified.intent, 'problem');
    assert.equal(classified.tookDose, true);
    assert.equal(classified.escalate, true);

    const confirmed = confirmAll(parsed);
    const ans = await answerWithFallback('அ... night tablet சாப்பாட்டுக்கு முன்னாடியா இல்லை அப்புறமா?', confirmed, {
      fetchImpl: failingFetch,
      getEnv,
    });
    assert.equal(ans.provider, 'rules');
    assert.equal(ans.kind, 'answer');
    assert.equal(ans.cardId, 'm2');
  });

  await test('Express router serves POST /api/parse, /api/classify, /api/answer on an ephemeral port', async () => {
    const app = express();
    app.use('/api', createBrainRouter({ getEnv: () => undefined }));
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (server.address() as AddressInfo).port;
      const base = `http://127.0.0.1:${port}/api`;

      // 400 validation
      const bad = await fetch(`${base}/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(bad.status, 400);

      // /parse
      const pRes = await fetch(`${base}/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: REAL_DOCTOR_TRANSCRIPT }),
      });
      assert.equal(pRes.status, 200);
      const pJson = (await pRes.json()) as ParsedPlan & { provider: string };
      assert.equal(pJson.provider, 'rules');
      assert.equal(pJson.medicines.length, 2);

      // /classify
      const cRes = await fetch(`${base}/classify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ words: 'இந்த tablet சாப்பிட்டேன் nightக்கு. ஆனா கொஞ்சம் தலை சுத்துது' }),
      });
      assert.equal(cRes.status, 200);
      const cJson = (await cRes.json()) as any;
      assert.equal(cJson.provider, 'rules');
      assert.equal(cJson.escalate, true);
      assert.equal(cJson.tookDose, true);

      // /answer
      const aRes = await fetch(`${base}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'அ... night tablet சாப்பாட்டுக்கு முன்னாடியா இல்லை அப்புறமா?',
          plan: confirmAll(pJson),
        }),
      });
      assert.equal(aRes.status, 200);
      const aJson = (await aRes.json()) as any;
      assert.equal(aJson.provider, 'rules');
      assert.equal(aJson.kind, 'answer');
      assert.equal(aJson.cardId, 'm2');
      assert.ok(Array.isArray(aJson.sourceSpan));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  console.log(`\nResult: ${passed} passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

run();
