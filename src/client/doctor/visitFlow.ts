// Doctor visit orchestration: listen (speaker box clip or real mic) → Scribe → OpenAI → review.
// Both keys are required: without them (config.ready false) nothing here starts.
import * as confirm from '../../shared/confirm';
import type { ConfirmAction, MedicineCard, Utterance } from '../../shared/types';
import { stopAll } from '../components/audio';
import { brainErrorText, parseVisit } from '../components/brainBridge';
import { clipId, patientFor } from '../components/demoData';
import { setLevel } from '../components/levelBus';
import { captureClip, captureMic, type CaptureHandle } from '../components/voiceBridge';
import { currentEpoch, useStore, type FixMode, type Source } from '../store';

let cap: CaptureHandle | null = null;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const isVisitBusy = () => {
  const p = useStore.getState().phase;
  return p === 'listening' || p === 'parsing';
};

export async function startVisit(source: Source) {
  const st = useStore.getState();
  if (!st.config.ready || isVisitBusy() || st.phase === 'sent') return;
  stopAll();
  const pt = patientFor(st.lang);
  const id = clipId('doctor', pt.lang);
  const e = currentEpoch();
  st.startListening(source);
  // 'parsing' starts as soon as the audio is done and Scribe is working on it.
  const live = () => e === currentEpoch() && isVisitBusy();
  const opts = {
    lang: st.lang,
    onLevel: (l: number) => setLevel('doctor', l),
    onWords: (w: Utterance['words']) => live() && useStore.getState().setWords(w),
    onTranscribing: () => live() && useStore.getState().setPhase('parsing'),
    onError: (m: string) => live() && useStore.getState().setDoctorError(m),
  };
  const mine = (cap = source === 'clip' ? captureClip(id, opts) : captureMic(opts));
  const utt = await mine.done;
  if (cap === mine) cap = null; // a newer visit may own `cap` by now (Reset → Play again)
  setLevel('doctor', 0);
  if (!live()) return;
  if (!utt || !utt.text.trim()) {
    useStore.getState().cancelVisit();
    return;
  }
  await think(utt, e);
}

async function think(utt: Utterance, e: number) {
  const s = useStore.getState();
  s.setVisit(utt);
  s.setWords(utt.words);
  s.setParseFailed(false);
  s.setPhase('parsing');
  const [plan] = await Promise.all([parseVisit(utt, s.lang).catch((err: unknown) => err as Error), wait(1300)]);
  if (e !== currentEpoch() || useStore.getState().phase !== 'parsing') return;
  if (plan instanceof Error) {
    // No rules stand-in: the thinking screen says "Couldn't read that · try again" with ↻.
    console.warn('[sollu] parse failed', plan);
    useStore.getState().setParseFailed(true);
    return;
  }
  useStore.getState().setPlan(plan);
  useStore.getState().setPhase('review');
}

/** ↻ Try again on the thinking screen: send the same transcript to the brain again. */
export function retryParse() {
  const s = useStore.getState();
  if (s.phase !== 'parsing' || !s.parseFailed || !s.visit) return;
  void think(s.visit, currentEpoch());
}

/** ✓ on the sheet: stop and keep what was heard. */
export const endVisit = () => cap?.stop();

/** ✕ on the sheet: throw it away. */
export function discardVisit() {
  cap?.cancel();
  cap = null;
  setLevel('doctor', 0);
  useStore.getState().cancelVisit();
}

// ---------------------------------------------------------------- ● Fix / + say a medicine (hold and say it)

let fixCap: CaptureHandle | null = null;

/** Hold ● Fix ("Metformin twice a day") or "+ say a medicine" ("Pantoprazole forty morning"). */
export function startFix(mode: FixMode = 'fix') {
  const st = useStore.getState();
  if (fixCap || !st.config.ready) return;
  stopAll();
  st.setFixing(mode);
  st.setDoctorError(null);
  const mine = (fixCap = captureMic({
    lang: st.lang,
    onLevel: (l) => setLevel('doctor', l),
    onError: (m) => useStore.getState().setDoctorError(m),
  }));
  const e = currentEpoch();
  mine.done.then(async (utt) => {
    if (fixCap !== mine) return setLevel('doctor', 0); // cancelled (or replaced) already
    fixCap = null;
    setLevel('doctor', 0);
    if (e !== currentEpoch()) return;
    useStore.getState().setFixing(null);
    if (!utt?.text) return;
    const plan = useStore.getState().plan;
    if (mode === 'add' || !plan?.medicines.length) await addFromSpeech(utt, e);
    else applyFix(utt.text);
  });
}

export const endFix = () => fixCap?.stop();
export function cancelFix() {
  fixCap?.cancel();
  fixCap = null;
  useStore.getState().setFixing(null);
}

async function addFromSpeech(utt: Utterance, e: number) {
  let more;
  try {
    more = await parseVisit(utt, useStore.getState().lang);
  } catch (err) {
    if (e === currentEpoch()) useStore.getState().setDoctorError(brainErrorText(err)); // hold and say it again
    return;
  }
  if (e !== currentEpoch() || useStore.getState().phase !== 'review') return;
  if (!more.medicines.length) return useStore.getState().setDoctorError('No medicine heard · try again');
  useStore.getState().addMedicines(more);
}

function applyFix(said: string) {
  const s = useStore.getState();
  const plan = s.plan;
  if (!plan?.medicines.length) return;
  const t = said.toLowerCase();
  const target: MedicineCard =
    plan.medicines.find((m) => t.includes(m.name.toLowerCase().replace('…', ''))) ??
    plan.medicines.find((m) => m.status === 'amber' || m.status === 'red') ??
    plan.medicines[plan.medicines.length - 1];
  const interpret = (confirm as Record<string, unknown>).interpretConfirmation;
  if (typeof interpret !== 'function') return;
  try {
    const a = (interpret as (s: string, c: MedicineCard) => ConfirmAction)(said, target);
    if (a.action === 'pick' && target.candidates[a.index]) s.pickCandidate(target.id, target.candidates[a.index]);
    if (a.action === 'update') s.updateMedicine(target.id, { ...(a.patch as Partial<MedicineCard>), status: 'confirmed' });
    if (a.action === 'confirm') s.updateMedicine(target.id, { status: 'confirmed' });
  } catch (err) {
    console.warn('[sollu] interpretConfirmation failed', err);
  }
}
