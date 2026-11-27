// Doctor visit orchestration: listen (speaker box clip or real mic) → think → review.
import * as confirm from '../../shared/confirm';
import type { ConfirmAction, MedicineCard, Utterance } from '../../shared/types';
import { stopAll } from '../components/audio';
import { parseVisit } from '../components/brainBridge';
import { clipId, patientFor } from '../components/demoData';
import { setLevel } from '../components/levelBus';
import { captureClip, captureMic, type CaptureHandle } from '../components/voiceBridge';
import { currentEpoch, useStore, type Source } from '../store';

let cap: CaptureHandle | null = null;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const isVisitBusy = () => {
  const p = useStore.getState().phase;
  return p === 'listening' || p === 'parsing';
};

export async function startVisit(source: Source) {
  const st = useStore.getState();
  if (isVisitBusy() || st.phase === 'sent') return;
  stopAll();
  const pt = patientFor(st.lang);
  const id = clipId('doctor', pt.lang);
  const e = currentEpoch();
  st.startListening(source);
  const live = () => e === currentEpoch() && useStore.getState().phase === 'listening';
  const opts = {
    lang: st.lang,
    onLevel: (l: number) => setLevel('doctor', l),
    onWords: (w: Utterance['words']) => live() && useStore.getState().setWords(w),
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
  await think(utt, source === 'clip' ? id : undefined, e);
}

async function think(utt: Utterance, id: string | undefined, e: number) {
  const s = useStore.getState();
  s.setVisit(utt);
  s.setWords(utt.words);
  s.setPhase('parsing');
  const [plan] = await Promise.all([parseVisit(utt, id), wait(1300)]);
  if (e !== currentEpoch() || useStore.getState().phase !== 'parsing') return;
  useStore.getState().setPlan(plan);
  useStore.getState().setPhase('review');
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

// ---------------------------------------------------------------- ● Fix (hold and say it)

let fixCap: CaptureHandle | null = null;

export function startFix() {
  if (fixCap) return;
  stopAll();
  const st = useStore.getState();
  st.setFixing(true);
  const mine = (fixCap = captureMic({
    lang: st.lang,
    onLevel: (l) => setLevel('doctor', l),
    onError: (m) => useStore.getState().setDoctorError(m),
  }));
  const e = currentEpoch();
  mine.done.then((utt) => {
    if (fixCap !== mine) return setLevel('doctor', 0); // cancelled (or replaced) already
    fixCap = null;
    setLevel('doctor', 0);
    if (e !== currentEpoch()) return;
    useStore.getState().setFixing(false);
    if (utt?.text) applyFix(utt.text);
  });
}

export const endFix = () => fixCap?.stop();
export function cancelFix() {
  fixCap?.cancel();
  fixCap = null;
  useStore.getState().setFixing(false);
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
