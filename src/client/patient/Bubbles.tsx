// Chat bubbles: doctor voice note, plan, Sollu text/reminder/alert, patient voice.
import { useEffect, useMemo, useState } from 'react';
import type { ChatMessage, DoseEvent } from '../../shared/types';
import { DOCTOR, useStore } from '../store';
import { GlossText } from './GlossText';
import { PlanMessage } from './PlanCard';
import { estimateSecs, playNote, toggleNote } from './player';
import { fmtTime, usePatientUi } from './session';
import { Alert, Bell, Check, ChevronDown, Clock, Mic, Pause, Phone, Play, Replay, Speaker } from './icons';
import { say } from './voice';

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

function Time({ at, light = false }: { at: number; light?: boolean }) {
  return <span className={`ml-2 inline-block translate-y-1 text-[11px] ${light ? 'text-white/70' : 'text-neutral-500'}`}>{fmtTime(at)}</span>;
}

/** Deterministic waveform bars from the message id. */
function useBars(id: string, n = 34) {
  return useMemo(() => {
    let h = 0;
    for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return Array.from({ length: n }, (_, i) => {
      h = (h * 1103515245 + 12345) >>> 0;
      const env = Math.sin((i / n) * Math.PI) * 0.5 + 0.5;
      return 0.2 + ((h >>> 16) % 100) / 100 * 0.8 * env;
    });
  }, [id, n]);
}

function Waveform({ id, progress, tone }: { id: string; progress: number; tone: 'green' | 'gray' }) {
  const bars = useBars(id);
  return (
    <div className="flex h-8 flex-1 items-center gap-[2px]" aria-hidden>
      {bars.map((b, i) => (
        <span
          key={i}
          className={`w-[3px] rounded-full transition-colors ${i / bars.length < progress ? (tone === 'green' ? 'bg-[#0b6e4f]' : 'bg-neutral-700') : 'bg-neutral-300'}`}
          style={{ height: `${Math.round(b * 100)}%` }}
        />
      ))}
    </div>
  );
}

export function VoiceNote({ m }: { m: ChatMessage }) {
  const playing = usePatientUi((s) => s.playingId === m.id);
  const progress = usePatientUi((s) => (s.playingId === m.id ? s.progress : 0));
  const [secs, setSecs] = useState(() => estimateSecs(m.text));
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (!m.audioUrl) return;
    const a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => isFinite(a.duration) && a.duration > 0 && setSecs(a.duration);
    a.src = m.audioUrl;
  }, [m.audioUrl]);

  return (
    <div className="w-[290px]">
      <div className="flex items-center gap-2.5">
        <div className="relative shrink-0">
          <div className="grid h-12 w-12 place-items-center rounded-full bg-gradient-to-br from-emerald-500 to-[#0b6e4f] text-[17px] font-bold text-white">PR</div>
          <span className="absolute -bottom-0.5 -right-0.5 grid h-5 w-5 place-items-center rounded-full bg-white text-[#0b6e4f] shadow">
            <Mic size={12} />
          </span>
        </div>
        <button
          onClick={() => toggleNote(m)}
          aria-label={playing ? 'Pause doctor voice note' : 'Play doctor voice note'}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[#0b6e4f] hover:bg-emerald-50"
        >
          {playing ? <Pause size={26} /> : <Play size={26} />}
        </button>
        <div className="min-w-0 flex-1">
          <Waveform id={m.id} progress={progress} tone="green" />
          <div className="flex justify-between text-[12px] text-neutral-500">
            <span>{playing ? mmss(progress * secs) : mmss(secs)}</span>
            <span>{fmtTime(m.at)}</span>
          </div>
        </div>
      </div>
      {m.text && (
        <div className="mt-2 rounded-xl bg-neutral-50 px-2.5 py-2">
          <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between text-[12px] font-semibold uppercase tracking-wide text-neutral-500">
            Doctor sonnadhu · transcript
            <ChevronDown size={16} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
          {open && (
            <p className="mt-1 text-[16px] leading-relaxed text-neutral-800">
              <GlossText text={m.text} />
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function SolluLabel({ id, text }: { id: string; text: string }) {
  const speaking = usePatientUi((s) => s.speakingId === id);
  return (
    <div className="mb-0.5 flex items-center justify-between gap-3">
      <span className="text-[13px] font-bold text-[#0b6e4f]">Sollu</span>
      <button
        onClick={() => void say(text, id)}
        aria-label="Hear again"
        className={`grid h-8 w-8 place-items-center rounded-full ${speaking ? 'animate-pulse bg-[#0b6e4f] text-white' : 'text-[#0b6e4f] hover:bg-emerald-50'}`}
      >
        <Speaker size={17} />
      </button>
    </div>
  );
}

function DoctorReplayChip() {
  const note = useStore((s) => s.messages.find((x) => x.from === 'doctor' && x.kind === 'voice'));
  if (!note) return null;
  return (
    <button
      onClick={() => void playNote(note)}
      className="mt-2 flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[14px] font-semibold text-[#0b6e4f]"
    >
      <Replay size={15} /> Doctor voice-la kelunga
    </button>
  );
}

function SolluText({ m }: { m: ChatMessage }) {
  const meta = usePatientUi((s) => s.meta[m.id]);
  const text = m.text ?? '';
  return (
    <div className="max-w-[270px]">
      <SolluLabel id={m.id} text={text} />
      {meta?.understood !== undefined && meta.understood !== null && (
        <div
          className={`mb-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-bold ${meta.understood ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}
        >
          {meta.understood ? <Check size={12} /> : <Alert size={12} />} {meta.understood ? 'Correct-a purinjirukku' : 'Konjam thappu'}
        </div>
      )}
      <p className="text-[17px] leading-snug text-neutral-900">
        <GlossText text={text} />
        <Time at={m.at} />
      </p>
      {meta?.answerKind === 'refer' && (
        <a
          href={`tel:${DOCTOR.phone.replace(/[^\d+]/g, '')}`}
          className="mt-2 flex items-center justify-center gap-2 rounded-xl bg-[#0b6e4f] px-3 py-2.5 text-[16px] font-bold text-white"
        >
          <Phone size={18} /> Clinic: {DOCTOR.phone}
        </a>
      )}
      {meta?.answerKind === 'emergency' && (
        <a href="tel:108" className="mt-2 flex items-center justify-center gap-2 rounded-xl bg-red-600 px-3 py-2.5 text-[18px] font-extrabold text-white">
          <Phone size={20} /> 108 koopidunga
        </a>
      )}
      {(meta?.answerKind === 'answer' || meta?.answerKind === 'refer') && <DoctorReplayChip />}
    </div>
  );
}

function statusChip(d: DoseEvent | undefined, superseded: boolean) {
  if (superseded) return { cls: 'bg-sky-100 text-sky-800', icon: <Clock size={14} />, text: 'Innum illa · thirumba kettaachu' };
  if (!d) return null;
  switch (d.status) {
    case 'taken':
      return { cls: 'bg-emerald-100 text-emerald-800', icon: <Check size={14} />, text: 'Saapittaachu' };
    case 'upcoming':
    case 'not_yet':
      return { cls: 'bg-sky-100 text-sky-800', icon: <Clock size={14} />, text: `Innum illa · ${fmtTime(d.at)}-ku thirumba` };
    case 'skipped':
      return { cls: 'bg-neutral-200 text-neutral-700', icon: <span className="font-bold">✕</span>, text: 'Skip pannitaanga' };
    case 'problem':
      return { cls: 'bg-red-100 text-red-800', icon: <Alert size={14} />, text: 'Problem · doctor-kku solliyaachu' };
    default:
      return { cls: 'bg-amber-100 text-amber-800', icon: <Bell size={14} />, text: 'Pathil varala' };
  }
}

function Reminder({ m, superseded }: { m: ChatMessage; superseded: boolean }) {
  const dose = useStore((s) => s.doses.find((d) => d.id === m.doseId));
  const inCall = usePatientUi((s) => s.calls.some((c) => c.type === 'dose' && !!m.doseId && c.doseIds.includes(m.doseId)));
  const enqueue = usePatientUi((s) => s.enqueue);
  const chip = statusChip(dose, superseded);
  const text = m.text ?? '';
  return (
    <div className="w-[280px] overflow-hidden rounded-2xl border border-amber-200 bg-amber-50/70">
      <div className="flex items-center gap-2 bg-amber-100/80 px-3 py-1.5 text-[13px] font-bold text-amber-900">
        <Bell size={15} /> Sollu check-in · {fmtTime(m.at)}
      </div>
      <div className="px-3 py-2">
        <SolluLabel id={m.id} text={text} />
        <p className="text-[17px] leading-snug text-neutral-900">
          <GlossText text={text} />
        </p>
        {chip && (
          <div className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-bold ${chip.cls}`}>
            {chip.icon} {chip.text}
          </div>
        )}
        {dose?.patientWords && !superseded && <div className="mt-1.5 text-[14px] italic text-neutral-600">“{dose.patientWords}”</div>}
        {!superseded && dose?.status === 'asked' && (
          <button
            disabled={inCall}
            onClick={() => enqueue({ type: 'dose', doseIds: [dose.id] })}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#1faa59] py-2.5 text-[16px] font-bold text-white disabled:opacity-60"
          >
            <Phone size={18} /> {inCall ? 'Pesikittu irukku…' : 'Ippo pathil sollunga'}
          </button>
        )}
      </div>
    </div>
  );
}

function AlertBubble({ m }: { m: ChatMessage }) {
  return (
    <div className="mx-auto w-[300px] rounded-2xl border border-red-200 bg-red-50 px-3 py-2.5 text-red-900 shadow-sm">
      <div className="flex items-center gap-2 text-[14px] font-bold">
        <Alert size={18} /> Doctor-kku alert anuppiyaachu
      </div>
      <p className="mt-1 text-[15px] leading-snug">{m.text}</p>
      <div className="mt-1.5 flex items-center justify-between text-[12px] text-red-800/80">
        <span>Romba kashtama irundha 108 koopidunga.</span>
        <span>{fmtTime(m.at)}</span>
      </div>
    </div>
  );
}

function PatientBubble({ m }: { m: ChatMessage }) {
  const playing = usePatientUi((s) => s.playingId === m.id);
  const progress = usePatientUi((s) => (s.playingId === m.id ? s.progress : 0));
  return (
    <div className="max-w-[260px]">
      {m.kind === 'voice' && m.audioUrl && (
        <div className="mb-1 flex w-[220px] items-center gap-2">
          <button onClick={() => toggleNote({ ...m, text: '' })} aria-label="Play my voice" className="grid h-9 w-9 place-items-center rounded-full text-neutral-700">
            {playing ? <Pause size={20} /> : <Play size={20} />}
          </button>
          <Waveform id={m.id} progress={progress} tone="gray" />
        </div>
      )}
      <p className="text-[17px] leading-snug text-neutral-900">
        <Mic size={14} className="mr-1 inline -translate-y-0.5 text-neutral-500" />
        {m.text}
        <Time at={m.at} />
      </p>
    </div>
  );
}

export function MessageView({ m, superseded }: { m: ChatMessage; superseded: boolean }) {
  const plan = useStore((s) => s.plan);

  if (m.kind === 'alert') return <AlertBubble m={m} />;
  if (m.kind === 'plan')
    return (
      <div className="flex justify-start">
        {plan ? <PlanMessage plan={plan} /> : <div className="rounded-xl bg-white px-3 py-2 text-neutral-500">Plan</div>}
      </div>
    );

  if (m.from === 'patient')
    return (
      <div className="flex justify-end">
        <div className="relative rounded-2xl rounded-tr-md bg-[#d9fdd3] px-3 py-2 shadow-sm">
          <PatientBubble m={m} />
        </div>
      </div>
    );

  if (m.kind === 'reminder')
    return (
      <div className="flex justify-start">
        <Reminder m={m} superseded={superseded} />
      </div>
    );

  return (
    <div className="flex justify-start">
      <div className="rounded-2xl rounded-tl-md bg-white px-3 py-2 shadow-sm">
        {m.from === 'doctor' && m.kind === 'voice' ? (
          <VoiceNote m={m} />
        ) : m.from === 'doctor' ? (
          <p className="max-w-[270px] text-[17px] leading-snug">
            <GlossText text={m.text ?? ''} />
            <Time at={m.at} />
          </p>
        ) : (
          <SolluText m={m} />
        )}
      </div>
    </div>
  );
}
