import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore, PATIENT } from '../store';
import type { FollowUpCard, Lang, MedicineCard, Plan } from '../../shared/types';
import { parsePlan, normalizePlan } from '../../shared/parser';
import { readBack, interpretConfirmation } from '../../shared/confirm';
import { SAMPLE_PLANS } from '../../shared/samples';
import { parseRemote } from '../voice/api';
import { beep, hear, onMicLevel, say, stopListening, stopSpeaking, sttSupported } from './voiceKit';
import { FollowUpCardView, MedicineCardView } from './PlanCard';
import { useOnReset } from './useOnReset';
import { CheckIcon, KeyboardIcon, MicIcon, PlayIcon, SendIcon, SparkIcon, SpeakerIcon, StopIcon } from './icons';

type AnyCard = MedicineCard | FollowUpCard;
type LoopState = 'off' | 'speaking' | 'listening' | 'thinking';
type HeardEntry = { id: number; card: string; said: string; result: string; tone: 'good' | 'warn' | 'bad' | 'info' };

const LANGS: { key: Lang; label: string; sub: string }[] = [
  { key: 'en', label: 'Tanglish', sub: 'en-IN' },
  { key: 'ta', label: 'Tamil', sub: 'ta-IN' },
];

const NOT_CONFIRMED = 'Innum oru card confirm pannala.';
const SEND_WORDS = /\b(send|sent|anupp\w*|anuppu|bhej\w*)\b/i;

const cardLabel = (c: AnyCard) => ('name' in c ? c.name : 'Tests & follow-up');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Re-run drug-list validation on one edited medicine card (status/issues/candidates). */
function renormMedicine(card: MedicineCard, followUp: FollowUpCard): MedicineCard {
  const clean: MedicineCard = { ...card, status: 'unconfirmed', issues: [], candidates: [] };
  try {
    const m = normalizePlan({ medicines: [clean], followUp }).medicines[0];
    if (m)
      return {
        ...clean,
        name: m.name || clean.name,
        matchScore: m.matchScore,
        candidates: m.candidates,
        issues: m.issues,
        status: m.status === 'confirmed' ? 'unconfirmed' : m.status,
      };
  } catch {
    /* keep clean */
  }
  return clean;
}

function renormFollowUp(f: FollowUpCard): FollowUpCard {
  const clean: FollowUpCard = { ...f, status: 'unconfirmed', issues: [] };
  try {
    const n = normalizePlan({ medicines: [], followUp: clean }).followUp;
    if (n) return { ...clean, issues: n.issues, status: n.status === 'confirmed' ? 'unconfirmed' : n.status };
  } catch {
    /* keep clean */
  }
  return clean;
}

export function VisitTab({ consent, onNeedConsent, onShowFollowUps }: { consent: boolean; onNeedConsent(): void; onShowFollowUps(): void }) {
  const config = useStore((s) => s.config);
  const phase = useStore((s) => s.phase);
  const transcript = useStore((s) => s.transcript);
  const plan = useStore((s) => s.plan);
  const doctorAudioUrl = useStore((s) => s.doctorAudioUrl);
  const { setPhase, setTranscript, setDoctorAudio, setPlan, updateMedicine, updateFollowUp, send } = useStore.getState();

  const [lang, setLang] = useState<Lang>('en');
  const [recording, setRecording] = useState(false);
  const [level, setLevel] = useState(0);
  const [interim, setInterim] = useState('');
  const [failures, setFailures] = useState(0);
  const [notice, setNotice] = useState<{ tone: 'warn' | 'info'; text: string } | null>(null);
  const [typed, setTyped] = useState('');
  const [sampleBusy, setSampleBusy] = useState(false);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loop, setLoop] = useState<LoopState>('off');
  const [liveHeard, setLiveHeard] = useState('');
  const [heard, setHeard] = useState<HeardEntry[]>([]);
  const [sendMsg, setSendMsg] = useState<string | null>(null);

  const recAbort = useRef<AbortController | null>(null);
  const loopAbort = useRef<AbortController | null>(null);
  const sampleAbort = useRef<{ aborted: boolean } | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const heardSeq = useRef(0);

  const supported = useMemo(() => sttSupported(), []);
  const showTypeBox = !supported || failures >= 2;
  const busy = recording || sampleBusy || phase === 'parsing' || loop !== 'off';

  useOnReset(() => {
    recAbort.current?.abort();
    loopAbort.current?.abort();
    if (sampleAbort.current) sampleAbort.current.aborted = true;
    stopSpeaking();
    setRecording(false);
    setInterim('');
    setFailures(0);
    setNotice(null);
    setTyped('');
    setSampleBusy(false);
    setActiveId(null);
    setLoop('off');
    setLiveHeard('');
    setHeard([]);
    setSendMsg(null);
  });

  useEffect(
    () => () => {
      recAbort.current?.abort();
      loopAbort.current?.abort();
      stopSpeaking();
    },
    [],
  );

  useEffect(() => {
    if (activeId) cardRefs.current[activeId]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeId]);

  const logHeard = (card: string, said: string, result: string, tone: HeardEntry['tone']) =>
    setHeard((h) => [{ id: heardSeq.current++, card, said, result, tone }, ...h].slice(0, 6));

  // ------------------------------------------------------------ parse

  async function runParse(text: string) {
    setNotice(null);
    setSendMsg(null);
    setHeard([]);
    setPhase('parsing');
    const started = Date.now();
    let p: Plan | null = null;
    if (config.llm) {
      try {
        p = await parseRemote(text);
      } catch {
        p = null;
      }
    }
    if (!p) {
      try {
        p = parsePlan(text);
      } catch {
        p = null;
      }
    }
    const left = 650 - (Date.now() - started);
    if (left > 0) await wait(left);
    if (!p) {
      setPhase('idle');
      setNotice({ tone: 'warn', text: 'Could not read the plan. Innoru thadava sollunga.' });
      return;
    }
    setPlan(p);
    setPhase('review');
    if (!p.medicines.length) setNotice({ tone: 'warn', text: 'No medicines found in that. Speak again, or edit the text.' });
  }

  // ------------------------------------------------------------ record

  async function toggleRecording() {
    if (recording) {
      if (!stopListening()) recAbort.current?.abort();
      return;
    }
    if (!consent) {
      onNeedConsent();
      setNotice({ tone: 'warn', text: `Tick ${PATIENT.name}'s consent before recording.` });
      return;
    }
    if (!supported) {
      setNotice({ tone: 'warn', text: 'Speech recognition is not available in this browser. Type the plan or pick a sample.' });
      return;
    }
    stopSpeaking();
    setNotice(null);
    setInterim('');
    setRecording(true);
    const prevPhase = useStore.getState().phase;
    setPhase('listening');
    const ac = new AbortController();
    recAbort.current = ac;
    const offLevel = onMicLevel(setLevel);
    // Auto mode: ends after a 3.5 s pause or 6 s of nothing; a tap on the mic ends it early.
    const res = await hear({ lang, maxMs: 60_000, signal: ac.signal, onInterim: setInterim, silenceMs: 3500, noSpeechMs: 6000 });
    offLevel();
    setLevel(0);
    setRecording(false);
    if (useStore.getState().phase !== 'listening') return; // reset while recording

    if (!res.text) {
      const n = failures + 1;
      setFailures(n);
      setPhase(prevPhase === 'listening' || prevPhase === 'parsing' ? 'idle' : prevPhase);
      if (res.aborted) return;
      const spoken =
        n >= 2 ? 'Sariya kekkala. Type pannunga, illa sample use pannunga.' : res.interim ? 'Sariya kekkala, innoru thadava sollunga.' : 'Kekkudha? Mic-a thottu sollunga.';
      setNotice({ tone: 'warn', text: res.error ? `${res.error}` : spoken });
      void say(spoken, lang);
      return;
    }
    const blob = res.audioBlob ?? null;
    const old = useStore.getState().doctorAudioUrl;
    if (blob) {
      if (old) URL.revokeObjectURL(old);
      setDoctorAudio(URL.createObjectURL(blob));
    }
    setInterim('');
    setTranscript(res.text);
    await runParse(res.text);
  }

  async function playSample(text: string) {
    if (busy) return;
    stopSpeaking();
    const token = { aborted: false };
    sampleAbort.current = token;
    setSampleBusy(true);
    setNotice(null);
    const old = useStore.getState().doctorAudioUrl;
    if (old) URL.revokeObjectURL(old);
    setDoctorAudio(null);
    const prevPhase = useStore.getState().phase;
    setPhase('listening');
    setInterim('');
    const words = text.split(/\s+/);
    const typing = (async () => {
      for (let i = 1; i <= words.length && !token.aborted; i++) {
        setInterim(words.slice(0, i).join(' '));
        await wait(260);
      }
    })();
    await Promise.all([say(text, lang), typing]);
    if (token.aborted) return;
    setSampleBusy(false);
    setInterim('');
    if (useStore.getState().phase !== 'listening') {
      setPhase(prevPhase);
      return;
    }
    setTranscript(text);
    await runParse(text);
  }

  async function submitTyped() {
    const t = typed.trim();
    if (!t || busy) return;
    setTranscript(t);
    await runParse(t);
  }

  // ------------------------------------------------------------ card ops

  const getCard = (id: string): AnyCard | undefined => {
    const p = useStore.getState().plan;
    if (!p) return undefined;
    return id === 'followup' ? p.followUp : p.medicines.find((m) => m.id === id);
  };

  function applyPatch(id: string, patch: Partial<MedicineCard> | Partial<FollowUpCard>) {
    const p = useStore.getState().plan;
    if (!p) return;
    setSendMsg(null);
    if (id === 'followup') {
      const next = renormFollowUp({ ...p.followUp, ...(patch as Partial<FollowUpCard>), id: 'followup' });
      updateFollowUp(next);
    } else {
      const m = p.medicines.find((x) => x.id === id);
      if (!m) return;
      const next = renormMedicine({ ...m, ...(patch as Partial<MedicineCard>), id }, p.followUp);
      updateMedicine(id, next);
    }
  }

  function pick(id: string, index: number) {
    const c = getCard(id);
    if (!c || !('name' in c)) return;
    const name = c.candidates[index];
    if (!name) return;
    applyPatch(id, { name });
  }

  function confirmCard(id: string) {
    setSendMsg(null);
    if (id === 'followup') updateFollowUp({ status: 'confirmed' });
    else updateMedicine(id, { status: 'confirmed' });
  }

  // ------------------------------------------------------------ send

  async function doSend() {
    const r = send();
    if (!r.ok) {
      const msg = useStore.getState().plan ? NOT_CONFIRMED : r.reason;
      setSendMsg(msg);
      await say(msg, lang);
      return false;
    }
    setSendMsg(null);
    void say(`Anuppiyaachu. ${PATIENT.name} phone-ku poyiduchu.`, lang);
    return true;
  }

  // ------------------------------------------------------------ voice confirm loop

  async function runConfirmLoop() {
    if (loop !== 'off') {
      loopAbort.current?.abort();
      stopListening();
      stopSpeaking();
      return;
    }
    if (!supported) {
      setNotice({ tone: 'warn', text: 'Voice confirm needs speech recognition. Click Confirm on each card instead.' });
      return;
    }
    const ac = new AbortController();
    loopAbort.current = ac;
    const sig = ac.signal;
    setSendMsg(null);
    setNotice(null);

    try {
      const p0 = useStore.getState().plan;
      const ids = p0 ? [...p0.medicines.map((m) => m.id), 'followup'] : [];
      for (const id of ids) {
        if (sig.aborted) break;
        if (getCard(id)?.status === 'confirmed') continue;
        setActiveId(id);
        let unclear = 0;
        for (let round = 0; round < 6 && !sig.aborted; round++) {
          const card = getCard(id);
          if (!card) break;
          setLoop('speaking');
          setLiveHeard('');
          await say(readBack(card), lang);
          if (sig.aborted) break;
          await beep();
          setLoop('listening');
          const r = await hear({ lang, maxMs: 10_000, signal: sig, onInterim: setLiveHeard, silenceMs: 1500, noSpeechMs: 7000 });
          if (sig.aborted) break;
          setLoop('thinking');
          const said = r.text;
          const latest = getCard(id) ?? card;
          if (!said) {
            unclear++;
            logHeard(cardLabel(latest), '(nothing heard)', unclear >= 2 ? 'left for you' : 'asked again', 'warn');
            if (unclear >= 2) {
              await say('Sari, idha neenga click panni confirm pannunga.', lang);
              break;
            }
            await say('Kekkudha? Innoru thadava sollunga.', lang);
            continue;
          }
          const act = interpretConfirmation(said, latest);
          if (act.action === 'confirm') {
            confirmCard(id);
            logHeard(cardLabel(latest), said, 'confirmed', 'good');
            break;
          }
          if (act.action === 'pick') {
            const name = 'name' in latest ? latest.candidates[act.index] : undefined;
            if (name) {
              pick(id, act.index);
              logHeard(cardLabel(latest), said, `picked ${name}`, 'info');
              unclear = 0;
            } else {
              logHeard(cardLabel(latest), said, 'no such option', 'warn');
              unclear++;
              if (unclear >= 2) break;
            }
            continue;
          }
          if (act.action === 'update') {
            applyPatch(id, act.patch);
            logHeard(cardLabel(latest), said, 'updated', 'info');
            unclear = 0;
            if (act.say) await say(act.say, lang);
            continue;
          }
          // unclear
          unclear++;
          logHeard(cardLabel(latest), said, unclear >= 2 ? 'left for you' : 'not clear', 'warn');
          if (unclear >= 2) {
            await say('Sari, idha neenga click panni confirm pannunga.', lang);
            break;
          }
          await say(act.say, lang);
        }
      }
      setActiveId(null);
      if (sig.aborted) return;

      if (useStore.getState().allConfirmed()) {
        setLoop('speaking');
        await say('Ellaa card-um confirm aachu. Anuppalaama? Send sollunga.', lang);
        if (sig.aborted) return;
        await beep();
        setLoop('listening');
        setLiveHeard('');
        const r = await hear({ lang, maxMs: 7_000, signal: sig, onInterim: setLiveHeard, silenceMs: 1200, noSpeechMs: 6000 });
        if (sig.aborted) return;
        if (r.text) logHeard('Send', r.text, SEND_WORDS.test(r.text) ? 'sending' : 'not sent', SEND_WORDS.test(r.text) ? 'good' : 'info');
        if (SEND_WORDS.test(r.text)) {
          setLoop('thinking');
          await doSend();
        }
      } else {
        setSendMsg(NOT_CONFIRMED);
        await say(NOT_CONFIRMED, lang);
      }
    } finally {
      setActiveId(null);
      setLiveHeard('');
      setLoop('off');
      if (loopAbort.current === ac) loopAbort.current = null;
    }
  }

  // ------------------------------------------------------------ render

  const cards: AnyCard[] = plan ? [...plan.medicines, plan.followUp] : [];
  const confirmedCount = cards.filter((c) => c.status === 'confirmed').length;
  const sent = phase === 'sent';
  const highlightId = activeId ?? hoverId;
  const step = sent ? 3 : plan ? 2 : 1;

  return (
    <div className="space-y-5 p-6">
      <Steps step={step} />

      {!sent && (
        <Recorder
          compact={!!plan && !recording && !sampleBusy}
          consent={consent}
          recording={recording}
          sampleBusy={sampleBusy}
          disabled={busy && !recording}
          level={level}
          interim={interim}
          lang={lang}
          setLang={setLang}
          onMic={toggleRecording}
          onSample={playSample}
          showTypeBox={showTypeBox}
          typed={typed}
          setTyped={setTyped}
          onTyped={submitTyped}
          notice={notice}
          supported={supported}
        />
      )}

      {phase === 'parsing' && <ParsingSkeleton />}

      {transcript && phase !== 'listening' && (
        <SourceStrip
          transcript={transcript}
          cards={cards}
          highlightId={highlightId}
          audioUrl={doctorAudioUrl}
        />
      )}

      {plan && phase !== 'parsing' && phase !== 'listening' && (
        <section className="space-y-4">
          {sent ? (
            <SentBanner onShowFollowUps={onShowFollowUps} />
          ) : (
            <ActionBar
              confirmed={confirmedCount}
              total={cards.length}
              loop={loop}
              liveHeard={liveHeard}
              onLoop={runConfirmLoop}
              onSend={doSend}
              sendMsg={sendMsg}
              canLoop={cards.length > 0 && confirmedCount < cards.length}
            />
          )}

          {heard.length > 0 && !sent && <HeardLog entries={heard} />}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {plan.medicines.map((m) => (
              <div key={m.id} ref={(el) => (cardRefs.current[m.id] = el)} className={sent ? 'pointer-events-none' : ''}>
                <MedicineCardView
                  card={m}
                  active={activeId === m.id}
                  onHover={(on) => setHoverId(on ? m.id : null)}
                  onConfirm={() => confirmCard(m.id)}
                  onSave={(patch) => applyPatch(m.id, patch)}
                  onPick={(i) => pick(m.id, i)}
                />
              </div>
            ))}
            <div ref={(el) => (cardRefs.current.followup = el)} className={sent ? 'pointer-events-none' : ''}>
              <FollowUpCardView
                card={plan.followUp}
                active={activeId === 'followup'}
                onHover={(on) => setHoverId(on ? 'followup' : null)}
                onConfirm={() => confirmCard('followup')}
                onSave={(patch) => applyPatch('followup', patch)}
              />
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

// ================================================================== pieces

function Steps({ step }: { step: number }) {
  const items = ['Speak the plan', 'Confirm each card', 'Send to patient'];
  return (
    <ol className="flex items-center gap-2 text-xs">
      {items.map((label, i) => {
        const n = i + 1;
        const done = n < step;
        const now = n === step;
        return (
          <li key={label} className="flex items-center gap-2">
            <span
              className={`grid h-6 w-6 place-items-center rounded-full text-[11px] font-semibold ${
                done ? 'bg-teal-600 text-white' : now ? 'bg-neutral-900 text-white' : 'bg-neutral-100 text-neutral-400'
              }`}
            >
              {done ? <CheckIcon size={12} strokeWidth={3} /> : n}
            </span>
            <span className={`font-medium ${now ? 'text-neutral-900' : done ? 'text-teal-700' : 'text-neutral-400'}`}>{label}</span>
            {n < items.length && <span className="mx-1 h-px w-8 bg-neutral-200" />}
          </li>
        );
      })}
    </ol>
  );
}

function LangToggle({ lang, setLang, disabled }: { lang: Lang; setLang(l: Lang): void; disabled: boolean }) {
  return (
    <div className="inline-flex rounded-lg bg-neutral-100 p-0.5" role="radiogroup" aria-label="Recognition language">
      {LANGS.map((l) => (
        <button
          key={l.key}
          role="radio"
          aria-checked={lang === l.key}
          disabled={disabled}
          onClick={() => setLang(l.key)}
          className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
            lang === l.key ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-500 hover:text-neutral-800'
          } disabled:opacity-60`}
        >
          {l.label} <span className="text-[10px] text-neutral-400">{l.sub}</span>
        </button>
      ))}
    </div>
  );
}

function LevelBar({ level, active }: { level: number; active: boolean }) {
  const bars = 24;
  return (
    <div className="flex h-6 items-end gap-[3px]" aria-hidden>
      {Array.from({ length: bars }, (_, i) => {
        const center = 1 - Math.abs(i - (bars - 1) / 2) / (bars / 2);
        const h = active ? Math.max(0.12, Math.min(1, level * (0.55 + center * 0.9) * (0.8 + ((i * 37) % 10) / 25))) : 0.12;
        return (
          <span
            key={i}
            className={`w-[4px] rounded-full transition-[height] duration-75 ${active ? 'bg-teal-500' : 'bg-neutral-200'}`}
            style={{ height: `${h * 100}%` }}
          />
        );
      })}
    </div>
  );
}

function Recorder(props: {
  compact: boolean;
  consent: boolean;
  recording: boolean;
  sampleBusy: boolean;
  disabled: boolean;
  level: number;
  interim: string;
  lang: Lang;
  setLang(l: Lang): void;
  onMic(): void;
  onSample(t: string): void;
  showTypeBox: boolean;
  typed: string;
  setTyped(t: string): void;
  onTyped(): void;
  notice: { tone: 'warn' | 'info'; text: string } | null;
  supported: boolean;
}) {
  const { compact, consent, recording, sampleBusy, disabled, level, interim, lang, setLang, onMic } = props;
  const live = recording || sampleBusy;

  const samples = (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[11px] font-medium uppercase tracking-wide text-neutral-400">Use a sample</span>
      {SAMPLE_PLANS.map((s, i) => (
        <button
          key={i}
          title={s}
          disabled={disabled || recording}
          onClick={() => props.onSample(s)}
          className="inline-flex max-w-[220px] items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-3 py-1 text-xs text-neutral-700 hover:border-teal-400 hover:text-teal-800 disabled:opacity-50"
        >
          <PlayIcon size={10} className="shrink-0 text-teal-600" />
          <span className="truncate">{s}</span>
        </button>
      ))}
    </div>
  );

  const noticeEl = props.notice && (
    <div
      className={`rounded-lg px-3 py-2 text-sm ${
        props.notice.tone === 'warn' ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' : 'bg-sky-50 text-sky-900 ring-1 ring-sky-200'
      }`}
    >
      {props.notice.text}
    </div>
  );

  const typeBox = props.showTypeBox && (
    <div className="rounded-xl border border-dashed border-neutral-300 bg-neutral-50 p-3">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-neutral-600">
        <KeyboardIcon size={14} />
        {props.supported ? 'Voice did not work twice. Type the plan instead:' : 'Speech is not supported in this browser. Type the plan:'}
      </div>
      <textarea
        value={props.typed}
        onChange={(e) => props.setTyped(e.target.value)}
        rows={2}
        placeholder="Amlodipine 5 kaalaiyila onnu, Metformin 500 night-la saapaattukku apram…"
        className="w-full resize-none rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20"
      />
      <div className="mt-2 flex justify-end">
        <button
          onClick={props.onTyped}
          disabled={!props.typed.trim() || disabled}
          className="rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-neutral-700 disabled:opacity-40"
        >
          Make cards
        </button>
      </div>
    </div>
  );

  if (compact) {
    return (
      <section className="space-y-3 rounded-xl border border-neutral-200 bg-neutral-50/60 p-3">
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={onMic}
            disabled={disabled}
            className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-800 hover:border-teal-500 hover:text-teal-800 disabled:opacity-50"
          >
            <MicIcon size={15} /> Speak again
          </button>
          <LangToggle lang={lang} setLang={setLang} disabled={disabled} />
          <div className="ml-auto">{samples}</div>
        </div>
        {noticeEl}
        {typeBox}
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-neutral-200 bg-gradient-to-b from-white to-neutral-50 p-6 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-neutral-900">Speak the plan</h2>
          <p className="text-sm text-neutral-500">Say it the way you would tell {PATIENT.name}. Any mix of Tamil and English.</p>
        </div>
        <LangToggle lang={lang} setLang={setLang} disabled={live} />
      </div>

      <div className="mt-6 flex flex-col items-center">
        <div className="relative">
          {recording && (
            <span
              className="absolute inset-0 rounded-full bg-rose-400/30 transition-transform duration-100"
              style={{ transform: `scale(${1.15 + level * 0.6})` }}
            />
          )}
          <button
            onClick={onMic}
            disabled={disabled}
            aria-pressed={recording}
            aria-label={recording ? 'Stop recording' : 'Start recording'}
            className={`relative grid h-24 w-24 place-items-center rounded-full text-white shadow-lg transition-all focus:outline-none focus-visible:ring-4 focus-visible:ring-teal-500/30 disabled:cursor-not-allowed ${
              recording
                ? 'bg-rose-500 hover:bg-rose-600'
                : consent
                  ? 'bg-teal-600 hover:scale-105 hover:bg-teal-700'
                  : 'bg-neutral-300'
            } ${disabled ? 'opacity-60' : ''}`}
          >
            {recording ? <StopIcon size={30} /> : <MicIcon size={36} strokeWidth={1.8} />}
          </button>
        </div>
        <div className="mt-4 text-sm font-medium text-neutral-700">
          {recording ? 'Listening… tap to stop' : sampleBusy ? 'Playing sample…' : consent ? 'Tap to speak' : 'Tick consent above to record'}
        </div>
        <div className="mt-3">
          <LevelBar level={sampleBusy ? 0.5 + Math.random() * 0.3 : level} active={live} />
        </div>
      </div>

      <div
        className={`mt-5 min-h-[64px] rounded-xl border px-4 py-3 text-[17px] leading-relaxed ${
          live ? 'border-teal-200 bg-white' : 'border-neutral-200 bg-white/60'
        }`}
      >
        {interim ? (
          <span className="text-neutral-900">
            {interim}
            {live && <span className="ml-0.5 inline-block h-5 w-[2px] translate-y-1 animate-pulse bg-teal-500" />}
          </span>
        ) : (
          <span className="text-neutral-400">
            {live ? 'Listening for the plan…' : '“Indha BP tablet Amlodipine 5 kaalaiyila onnu, Metformin 500 night-la saapaattukku apram…”'}
          </span>
        )}
      </div>

      <div className="mt-4 space-y-3">
        {noticeEl}
        {samples}
        {typeBox}
      </div>
    </section>
  );
}

function ParsingSkeleton() {
  return (
    <section>
      <div className="mb-3 flex items-center gap-2 text-sm font-medium text-teal-700">
        <SparkIcon size={16} className="animate-spin [animation-duration:2s]" />
        Reading the plan into cards…
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="animate-pulse rounded-xl border border-neutral-200 bg-white p-4">
            <div className="flex gap-3">
              <div className="h-9 w-9 rounded-lg bg-neutral-100" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-1/2 rounded bg-neutral-100" />
                <div className="h-3 w-1/3 rounded bg-neutral-100" />
              </div>
            </div>
            <div className="mt-4 flex gap-2">
              <div className="h-6 w-20 rounded bg-neutral-100" />
              <div className="h-6 w-20 rounded bg-neutral-100" />
              <div className="h-6 w-24 rounded bg-neutral-100" />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** The transcript in the doctor's own words, with each card's source words marked. */
function SourceStrip({
  transcript,
  cards,
  highlightId,
  audioUrl,
}: {
  transcript: string;
  cards: AnyCard[];
  highlightId: string | null;
  audioUrl: string | null;
}) {
  const segments = useMemo(() => {
    const lower = transcript.toLowerCase();
    const ranges: { start: number; end: number; id: string }[] = [];
    for (const c of cards) {
      const src = c.sourceText?.trim();
      if (!src || src.length >= transcript.length * 0.95) continue;
      const at = lower.indexOf(src.toLowerCase());
      if (at >= 0) ranges.push({ start: at, end: at + src.length, id: c.id });
    }
    ranges.sort((a, b) => a.start - b.start);
    const out: { text: string; id: string | null }[] = [];
    let pos = 0;
    for (const r of ranges) {
      if (r.start < pos) continue;
      if (r.start > pos) out.push({ text: transcript.slice(pos, r.start), id: null });
      out.push({ text: transcript.slice(r.start, r.end), id: r.id });
      pos = r.end;
    }
    if (pos < transcript.length) out.push({ text: transcript.slice(pos), id: null });
    return out;
  }, [transcript, cards]);

  return (
    <section className="rounded-xl border border-neutral-200 bg-white px-4 py-3 shadow-sm">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-[11px] font-medium uppercase tracking-wide text-neutral-400">What you said</span>
        {audioUrl && <audio controls src={audioUrl} className="h-7 w-56" />}
      </div>
      <p className="text-[16px] leading-relaxed text-neutral-800">
        {segments.map((s, i) =>
          s.id ? (
            <mark
              key={i}
              className={`rounded px-0.5 transition-colors ${
                s.id === highlightId ? 'bg-teal-200 text-teal-950' : 'bg-transparent text-neutral-900 underline decoration-teal-300 decoration-2 underline-offset-4'
              }`}
            >
              {s.text}
            </mark>
          ) : (
            <span key={i}>{s.text}</span>
          ),
        )}
      </p>
    </section>
  );
}

function ActionBar({
  confirmed,
  total,
  loop,
  liveHeard,
  onLoop,
  onSend,
  sendMsg,
  canLoop,
}: {
  confirmed: number;
  total: number;
  loop: LoopState;
  liveHeard: string;
  onLoop(): void;
  onSend(): void;
  sendMsg: string | null;
  canLoop: boolean;
}) {
  const running = loop !== 'off';
  const all = total > 0 && confirmed === total;
  const statusText: Record<LoopState, ReactNode> = {
    off: null,
    speaking: (
      <span className="inline-flex items-center gap-1.5 text-teal-700">
        <SpeakerIcon size={14} className="animate-pulse" /> Reading back…
      </span>
    ),
    listening: (
      <span className="inline-flex items-center gap-1.5 text-rose-600">
        <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" /> Listening — say “Correct”, a correction, or “first / second”
      </span>
    ),
    thinking: <span className="text-neutral-500">Got it…</span>,
  };
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-3 shadow-sm">
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={onLoop}
          disabled={!running && !canLoop}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition disabled:opacity-40 ${
            running ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100' : 'bg-teal-600 text-white hover:bg-teal-700'
          }`}
        >
          {running ? <StopIcon size={14} /> : <MicIcon size={15} />}
          {running ? 'Stop' : 'Confirm by voice'}
        </button>
        <div className="flex min-w-[140px] flex-1 items-center gap-3">
          <div className="text-sm">
            <span className="font-semibold text-neutral-900">
              {confirmed}/{total}
            </span>{' '}
            <span className="text-neutral-500">confirmed</span>
          </div>
          <div className="h-1.5 max-w-[160px] flex-1 overflow-hidden rounded-full bg-neutral-100">
            <div className="h-full rounded-full bg-emerald-500 transition-all duration-300" style={{ width: `${total ? (confirmed / total) * 100 : 0}%` }} />
          </div>
        </div>
        <button
          onClick={onSend}
          disabled={running}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition disabled:opacity-40 ${
            all ? 'bg-neutral-900 text-white hover:bg-neutral-700' : 'border border-neutral-300 bg-white text-neutral-500 hover:bg-neutral-50'
          }`}
        >
          <SendIcon size={14} /> Send to {PATIENT.name}
        </button>
      </div>
      {(running || sendMsg) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-neutral-100 pt-2.5 text-sm">
          {running && statusText[loop]}
          {running && liveHeard && <span className="italic text-neutral-800">“{liveHeard}”</span>}
          {sendMsg && !running && (
            <span className="inline-flex items-center gap-1.5 font-medium text-rose-700">
              <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
              {sendMsg}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function HeardLog({ entries }: { entries: HeardEntry[] }) {
  const toneCls = {
    good: 'bg-emerald-100 text-emerald-800',
    warn: 'bg-amber-100 text-amber-800',
    bad: 'bg-rose-100 text-rose-700',
    info: 'bg-sky-100 text-sky-800',
  };
  return (
    <div className="rounded-xl bg-neutral-50 px-4 py-2.5">
      <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-neutral-400">Heard</div>
      <ul className="space-y-1">
        {entries.map((e, i) => (
          <li key={e.id} className={`flex items-center gap-2 text-sm ${i > 0 ? 'opacity-60' : ''}`}>
            <span className="w-36 shrink-0 truncate text-neutral-500">{e.card}</span>
            <span className="min-w-0 flex-1 truncate text-neutral-900">“{e.said}”</span>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${toneCls[e.tone]}`}>{e.result}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SentBanner({ onShowFollowUps }: { onShowFollowUps(): void }) {
  return (
    <div className="flex items-center gap-4 rounded-xl border border-emerald-200 bg-emerald-50 px-5 py-4">
      <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-emerald-600 text-white shadow">
        <CheckIcon size={22} strokeWidth={3} />
      </div>
      <div className="flex-1">
        <div className="text-base font-semibold text-emerald-900">Sent to {PATIENT.name}'s phone</div>
        <div className="text-sm text-emerald-800/80">Your voice note, the transcript and the confirmed cards. Sollu will check in at each dose time.</div>
      </div>
      <button
        onClick={onShowFollowUps}
        className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100"
      >
        View follow-ups →
      </button>
    </div>
  );
}
