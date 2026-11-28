// Patient side: hold-to-ask questions, check-in replies (voice or tile), and flags to the doctor.
// Voice goes to Scribe, then /api/answer or /api/classify (OpenAI). A failure shows a short line with
// ↻ Try again above the ask bar; there is no local stand-in. Without both keys nothing here starts.
import type { DoseEvent, Utterance } from '../../shared/types';
import { stopAll } from '../components/audio';
import { answer, brainErrorText, classifyReply, type ReplyResult } from '../components/brainBridge';
import { clipId, glossProblem, patientFor, problemClause } from '../components/demoData';
import { strings } from '../components/i18n';
import { setLevel } from '../components/levelBus';
import { captureClip, captureMic, type CaptureHandle } from '../components/voiceBridge';
import { NIGHT, currentEpoch, dayOf, useStore, type Source } from '../store';

let cap: CaptureHandle | null = null;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const pendingDose = (): DoseEvent | undefined => useStore.getState().doses.find((d) => d.status === 'asked');
export const isRecording = () => !!useStore.getState().patientRec;

async function record(kind: 'question' | 'reply', source: Source): Promise<Utterance | null> {
  const st = useStore.getState();
  if (st.patientRec || !st.config.ready) return null;
  stopAll();
  st.setPatientError(null);
  const pt = patientFor(st.lang);
  const e = currentEpoch();
  st.setPatientRec({ kind, source, startedAt: performance.now() });
  const opts = {
    lang: st.lang,
    onLevel: (l: number) => setLevel('patient', l),
    onWords: (w: Utterance['words']) => e === currentEpoch() && useStore.getState().setPatientWords(w),
    onError: (m: string) => e === currentEpoch() && useStore.getState().setPatientError({ text: m }),
  };
  const mine = (cap = source === 'clip' ? captureClip(clipId(kind, pt.lang), opts) : captureMic(opts));
  const utt = await mine.done;
  if (cap === mine) cap = null; // a newer recording may own `cap` by now (Reset → Play again)
  setLevel('patient', 0);
  if (e !== currentEpoch()) return null;
  useStore.getState().setPatientRec(null);
  return utt?.text.trim() ? utt : null;
}

/** Release the hold-to-talk button / let the clip finish. */
export const stopRecording = () => cap?.stop();
export const cancelRecording = () => {
  cap?.cancel();
};

/** Spoken length, excluding any lead-in silence. */
const span = (u: Utterance) => Math.max(1, u.durationSec - (u.audioStart ?? 0));

function addPatientVoice(utt: Utterance) {
  useStore.getState().addMessage({ from: 'patient', kind: 'voice', text: utt.text, audioUrl: utt.audioUrl, audioStart: utt.audioStart, durationSec: span(utt) });
}

/** Free question → the doctor's own clip and card line, or "call the clinic" / 108. */
export async function ask(source: Source) {
  const pending = pendingDose();
  if (pending) return reply(source); // a check-in is open: whatever she says answers it
  const utt = await record('question', source);
  if (!utt) return;
  addPatientVoice(utt);
  await answerFor(utt);
}

async function answerFor(utt: Utterance) {
  const e = currentEpoch();
  useStore.getState().setPatientError(null);
  const [a] = await Promise.all([
    answer(utt.text, useStore.getState().sentPlan, patientFor(useStore.getState().lang).lang).catch((err: unknown) => err as Error),
    wait(700),
  ]);
  if (e !== currentEpoch()) return;
  const s = useStore.getState();
  if (a instanceof Error) return s.setPatientError({ text: brainErrorText(a), retry: () => void answerFor(utt) });
  s.addMessage({ from: 'sollu', kind: 'answer', tone: a.tone, medicineId: a.tone === 'answer' ? a.medicineId : undefined, span: a.tone === 'answer' ? a.span : undefined, mascot: a.tone === 'answer' ? 'happy' : 'idle' });
}

/** Speaker box "reply": fast-forwards to the night check-in first if none is open. */
export async function reply(source: Source) {
  if (!useStore.getState().config.ready) return;
  const e = currentEpoch();
  let dose = pendingDose();
  if (!dose) {
    const s = useStore.getState();
    if (!s.sentPlan) return;
    const target = s.clock < NIGHT ? NIGHT : (dayOf(s.clock) + 1) * 1440 + NIGHT;
    s.advanceTo(target);
    dose = pendingDose();
    if (!dose) return;
    await wait(1400);
    if (e !== currentEpoch()) return;
  }
  const utt = await record('reply', source);
  if (!utt) return;
  addPatientVoice(utt);
  await classifyFor(dose, utt);
}

async function classifyFor(dose: DoseEvent, utt: Utterance) {
  const e = currentEpoch();
  useStore.getState().setPatientError(null);
  const pt = patientFor(useStore.getState().lang);
  const [r] = await Promise.all([classifyReply(utt.text, dose, pt.lang).catch((err: unknown) => err as Error), wait(700)]);
  if (e !== currentEpoch()) return;
  if (r instanceof Error) return useStore.getState().setPatientError({ text: brainErrorText(r), retry: () => void classifyFor(dose, utt) });
  resolveDose(dose, r, utt);
}

/** A check-in tile tap. */
export function tapTile(doseId: string, tile: 'taken' | 'later' | 'problem') {
  const dose = useStore.getState().doses.find((d) => d.id === doseId);
  if (!dose || dose.status !== 'asked') return;
  resolveDose(dose, { taken: tile === 'taken', later: tile === 'later', problem: tile === 'problem' }, null);
}

function resolveDose(dose: DoseEvent, r: ReplyResult, utt: Utterance | null) {
  const s = useStore.getState();
  const pt = patientFor(s.lang);
  const str = strings(pt.lang);
  const status = r.problem ? 'problem' : r.taken ? 'taken' : r.later ? 'not_yet' : 'not_yet';
  s.updateDose(dose.id, { status: r.taken ? 'taken' : status, patientWords: utt?.text });
  const e = currentEpoch();
  if (r.problem) {
    const words = utt?.text ?? str.tiles.problem;
    s.addMessage({ from: 'sollu', kind: 'logged', doseId: dose.id, taken: r.taken, problem: words, mascot: 'idle' });
    s.addFlag({
      patientId: pt.id,
      patientName: pt.name,
      words: problemClause(words),
      gloss: r.symptom ?? glossProblem(words),
      audioUrl: utt?.audioUrl,
      audioStart: utt?.audioStart,
      durationSec: utt ? span(utt) : undefined,
      doseId: dose.id,
    });
    if (r.taken) setTimeout(() => e === currentEpoch() && useStore.getState().addMessage({ from: 'sollu', kind: 'thanks', doseId: dose.id, mascot: 'happy' }), 900);
    return;
  }
  if (r.taken) return void s.addMessage({ from: 'sollu', kind: 'thanks', doseId: dose.id, mascot: 'happy' });
  s.addMessage({ from: 'sollu', kind: 'text', text: str.laterOk, doseId: dose.id, mascot: 'idle' });
}
