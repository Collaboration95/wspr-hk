// The follow-up agent's "Sollu voice check-in" call, shown over the phone screen.
// Ringing → accept → Sollu speaks → listens → classifies → records → replies. Unclear: one retry, then tap buttons.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { DoseEvent, FollowUpResult } from '../../shared/types';
import { reminderText } from '../../shared/followup';
import { PATIENT, useStore } from '../store';
import { DAY3_CHOICES, TAP_CHOICES, applyResult, checkUnderstanding, classify, day3Question, recordDay3, type Understanding } from './agent';
import { type CallItem, fmtTime, usePatientUi } from './session';
import { Check, Mic, Moon, Phone, PhoneDown, Sun, SunHigh } from './icons';
import { listenOnce, say, stopListeningNow, stopTalking } from './voice';
import { LevelBars } from './LevelBars';

type Phase = 'ringing' | 'speaking' | 'listening' | 'thinking' | 'replying' | 'choices' | 'done';

/** Soft two-tone ring through WebAudio while the call is ringing. */
function useRingtone(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioContext();
    } catch {
      return;
    }
    const c = ctx;
    const ring = () => {
      const t = c.currentTime;
      for (let i = 0; i < 2; i++) {
        const o = c.createOscillator();
        const g = c.createGain();
        o.frequency.value = i ? 660 : 880;
        o.type = 'sine';
        g.gain.setValueAtTime(0, t + i * 0.35);
        g.gain.linearRampToValueAtTime(0.06, t + i * 0.35 + 0.03);
        g.gain.linearRampToValueAtTime(0, t + i * 0.35 + 0.3);
        o.connect(g).connect(c.destination);
        o.start(t + i * 0.35);
        o.stop(t + i * 0.35 + 0.32);
      }
    };
    ring();
    const iv = setInterval(ring, 2200);
    return () => {
      clearInterval(iv);
      void c.close().catch(() => {});
    };
  }, [on]);
}

const TimingIcon = ({ d }: { d: DoseEvent }) =>
  d.timing === 'night' ? <Moon size={18} /> : d.timing === 'afternoon' ? <SunHigh size={18} /> : <Sun size={18} />;

export function CallOverlay() {
  const call = usePatientUi((s) => s.calls[0]);
  if (!call) return null;
  return <Call key={call.id} call={call} />;
}

function Call({ call }: { call: CallItem }) {
  const finishCall = usePatientUi((s) => s.finishCall);
  const allDoses = useStore((s) => s.doses);
  const plan = useStore((s) => s.plan);
  const clock = useStore((s) => s.clock);
  const doses = call.type === 'dose' ? (call.doseIds.map((id) => allDoses.find((d) => d.id === id)).filter(Boolean) as DoseEvent[]) : [];

  const [phase, setPhase] = useState<Phase>('ringing');
  const [caption, setCaption] = useState('');
  const [heard, setHeard] = useState('');
  const [level, setLevel] = useState<number | null>(null);
  const [secs, setSecs] = useState(0);
  const [outcome, setOutcome] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const listenCtrl = useRef<AbortController | null>(null);
  const question = useRef('');

  useRingtone(phase === 'ringing');

  useEffect(() => {
    if (phase === 'ringing' || phase === 'done') return;
    const iv = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(iv);
  }, [phase === 'ringing' || phase === 'done']);

  // Stop everything if the call unmounts (reset demo, etc.).
  useEffect(
    () => () => {
      ctrl.current?.abort();
      listenCtrl.current?.abort();
    },
    [],
  );

  // A dose call whose doses vanished (reset) just closes.
  useEffect(() => {
    if (call.type === 'dose' && doses.length === 0) finishCall();
  }, [call.type, doses.length, finishCall]);

  const alive = () => !ctrl.current?.signal.aborted;

  async function talk(text: string, p: Phase = 'speaking') {
    setPhase(p);
    setCaption(text);
    await say(text, `call:${call.id}`);
  }

  async function hear(): Promise<{ text: string; audioUrl?: string }> {
    setPhase('listening');
    setHeard('');
    setLevel(null);
    const lc = new AbortController();
    listenCtrl.current = lc;
    ctrl.current?.signal.addEventListener('abort', () => lc.abort());
    const r = await listenOnce({ signal: lc.signal, maxMs: 7000, onInterim: setHeard, onLevel: setLevel });
    listenCtrl.current = null;
    setHeard(r.text);
    return { text: r.text, audioUrl: r.audioBlob ? URL.createObjectURL(r.audioBlob) : undefined };
  }

  function end(after = 1600) {
    setPhase('done');
    setTimeout(() => finishCall(), after);
  }

  async function finishDose(words: string, res: FollowUpResult, audioUrl?: string) {
    applyResult(call.type === 'dose' ? call.doseIds : [], words, res, audioUrl);
    setOutcome(res.intent);
    await talk(res.reply, 'replying');
    if (alive()) end();
  }

  async function finishDay3(words: string, u: Understanding, audioUrl?: string) {
    recordDay3(question.current, words, u, audioUrl);
    setOutcome(u.ok === true ? 'understood' : u.ok === false ? 'misunderstood' : 'unclear');
    await talk(u.reply, 'replying');
    if (alive()) end();
  }

  async function accept() {
    ctrl.current = new AbortController();
    const st = useStore.getState();
    if (call.type === 'dose') {
      const first = doses[0];
      if (!first) return finishCall();
      let text = '';
      try {
        text = reminderText(first, PATIENT, st.plan);
      } catch {
        text = `${PATIENT.name} amma, ${first.medicineName} saapteengala?`;
      }
      if (doses.length > 1) text += ` ${doses.slice(1).map((d) => d.medicineName).join(', ')}-um.`;
      await talk(text);
      for (let attempt = 0; attempt < 2 && alive(); attempt++) {
        const h = await hear();
        if (!alive()) return;
        let retry = 'Sariya kekkala, innoru thadava sollunga. Saapteengala?';
        if (h.text) {
          setPhase('thinking');
          const res = await classify(h.text, first);
          if (!alive()) return;
          if (res.intent !== 'unclear') return finishDose(h.text, res, h.audioUrl);
          retry = res.reply || retry;
        }
        if (attempt === 0) await talk(retry);
      }
      if (!alive()) return;
      setPhase('choices');
      setCaption('Keezha irukkura button-a thottu sollunga.');
      void say('Keezha irukkura button-a thottu sollunga.', `call:${call.id}`);
    } else {
      if (!st.plan) return finishCall();
      const q = day3Question(st.plan);
      question.current = q;
      st.addMessage({ from: 'sollu', kind: 'text', text: q });
      await talk(q);
      for (let attempt = 0; attempt < 2 && alive(); attempt++) {
        const h = await hear();
        if (!alive()) return;
        if (h.text) {
          setPhase('thinking');
          const u = checkUnderstanding(h.text, st.plan);
          if (u.ok !== null || attempt === 1) return finishDay3(h.text, u, h.audioUrl);
          await talk(u.reply);
          continue;
        }
        if (attempt === 0) await talk('Sariya kekkala, innoru thadava sollunga.');
      }
      if (!alive()) return;
      setPhase('choices');
      setCaption('Keezha irukkura button-a thottu sollunga.');
      void say('Keezha irukkura button-a thottu sollunga.', `call:${call.id}`);
    }
  }

  function hangUp() {
    ctrl.current?.abort();
    listenCtrl.current?.abort();
    stopTalking();
    finishCall(); // doses stay 'asked'; the chat shows a call-back button
  }

  const isDay3 = call.type === 'day3';
  const title = isDay3 ? 'Sollu · Day 3 check' : 'Sollu voice check-in';
  const first = doses[0];

  return (
    <div className="absolute inset-0 z-40 flex flex-col overflow-hidden bg-gradient-to-b from-[#0d3b2e] via-[#0b5a43] to-[#062a20] pt-14 text-white">
      {/* caller */}
      <div className="flex flex-col items-center px-6 text-center">
        <div className="text-[13px] font-semibold uppercase tracking-[0.18em] text-emerald-200/80">
          {phase === 'ringing' ? 'Incoming voice call' : phase === 'done' ? 'Call ended' : mmss(secs)}
        </div>
        <div className="relative mt-6 grid h-32 w-32 place-items-center">
          {(phase === 'ringing' || phase === 'speaking' || phase === 'replying') && (
            <>
              <span className="absolute inset-0 animate-ping rounded-full bg-emerald-300/25" />
              <span className="absolute -inset-3 animate-pulse rounded-full bg-emerald-300/10" />
            </>
          )}
          <div className="relative grid h-28 w-28 place-items-center rounded-full bg-gradient-to-br from-emerald-300 to-emerald-600 text-[40px] font-extrabold shadow-xl ring-4 ring-white/15">
            ச
          </div>
        </div>
        <div className="mt-5 text-[26px] font-bold leading-tight">{title}</div>
        <div className="text-[15px] text-emerald-100/80">Dr. Priya Raman sarbaaga · {fmtTime(clock)}</div>
        {first && (
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            {doses.map((d) => (
              <span key={d.id} className="flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[15px] font-semibold ring-1 ring-white/20">
                <TimingIcon d={d} /> {d.medicineName}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* live captions */}
      <div className="mt-5 flex flex-1 flex-col items-center justify-start gap-3 px-5">
        {phase !== 'ringing' && caption && (
          <div className="w-full rounded-2xl bg-white/10 px-4 py-3 text-[18px] font-medium leading-snug ring-1 ring-white/15">
            <div className="mb-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-200">Sollu</div>
            {caption}
          </div>
        )}
        {(phase === 'listening' || ((phase === 'thinking' || phase === 'replying' || phase === 'done') && heard)) && (
          <div className="w-full self-end rounded-2xl bg-[#d9fdd3] px-4 py-3 text-[18px] leading-snug text-neutral-900">
            <div className="mb-0.5 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-emerald-800">
              <Mic size={12} /> Neenga
            </div>
            {heard || <span className="text-neutral-500">Kekkuren… pesunga</span>}
            {phase === 'listening' && (
              <div className="mt-2 flex items-center justify-between">
                <LevelBars level={level} className="text-emerald-700" />
                <button onClick={() => stopListeningNow(listenCtrl.current)} className="rounded-full bg-emerald-700 px-3 py-1 text-[13px] font-bold text-white">
                  Mudinjadhu
                </button>
              </div>
            )}
          </div>
        )}
        {phase === 'thinking' && <div className="text-[14px] text-emerald-100/80">Purinjukkiren…</div>}
        {outcome && phase !== 'choices' && <Outcome kind={outcome} />}
      </div>

      {/* actions */}
      <div className="px-6 pb-10">
        {phase === 'ringing' ? (
          <div className="flex items-end justify-around">
            <RoundBtn label="Vendaam" onClick={hangUp} cls="bg-red-500">
              <PhoneDown size={30} />
            </RoundBtn>
            <RoundBtn label="Edu" onClick={() => void accept()} cls="animate-bounce bg-[#25c35f]">
              <Phone size={30} />
            </RoundBtn>
          </div>
        ) : phase === 'choices' ? (
          <div className="space-y-2">
            {isDay3
              ? DAY3_CHOICES.map((c) => (
                  <button
                    key={c}
                    onClick={() => plan && void finishDay3(c, checkUnderstanding(c, plan))}
                    className="w-full rounded-2xl bg-white py-3.5 text-[19px] font-bold text-[#0b5a43]"
                  >
                    {c}
                  </button>
                ))
              : TAP_CHOICES.map((c) => (
                  <button key={c.label} onClick={() => void finishDose(c.words, c.result)} className={`w-full rounded-2xl py-3.5 text-[19px] font-bold ${c.cls}`}>
                    {c.label}
                  </button>
                ))}
          </div>
        ) : phase === 'done' ? (
          <div className="text-center text-[14px] text-emerald-100/70">Chat-la save aachu</div>
        ) : (
          <div className="flex justify-center">
            <RoundBtn label="Mudikka" onClick={hangUp} cls="bg-red-500">
              <PhoneDown size={30} />
            </RoundBtn>
          </div>
        )}
      </div>
    </div>
  );
}

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

function RoundBtn({ children, label, onClick, cls }: { children: ReactNode; label: string; onClick: () => void; cls: string }) {
  return (
    <button onClick={onClick} className="flex flex-col items-center gap-2" aria-label={label}>
      <span className={`grid h-[72px] w-[72px] place-items-center rounded-full shadow-lg ${cls}`}>{children}</span>
      <span className="text-[15px] font-semibold">{label}</span>
    </button>
  );
}

function Outcome({ kind }: { kind: string }) {
  const map: Record<string, { text: string; cls: string }> = {
    taken: { text: 'Saapittaachu', cls: 'bg-emerald-400 text-emerald-950' },
    not_yet: { text: '30 min-la thirumba kekkum', cls: 'bg-sky-300 text-sky-950' },
    skipped: { text: 'Skip · doctor paarppaanga', cls: 'bg-neutral-200 text-neutral-900' },
    problem: { text: '⚠ Doctor-kku alert poachu', cls: 'bg-red-400 text-red-950' },
    understood: { text: 'Correct-a purinjirukku', cls: 'bg-emerald-400 text-emerald-950' },
    misunderstood: { text: 'Doctor-kku theriyappaduththiyaachu', cls: 'bg-amber-300 text-amber-950' },
  };
  const o = map[kind];
  if (!o) return null;
  return (
    <div className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[15px] font-bold ${o.cls}`}>
      {kind === 'taken' || kind === 'understood' ? <Check size={16} /> : null}
      {o.text}
    </div>
  );
}
