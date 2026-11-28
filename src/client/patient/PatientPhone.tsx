// The patient's phone: a messaging thread with Dr. Priya (via Sollu) and a hold-to-ask bar.
import { Fragment, useEffect, useRef, useState } from 'react';
import { Mascot } from '../components/Mascot';
import { PhoneFrame } from '../components/PhoneFrame';
import { LiveWaveform } from '../components/Waveform';
import { fmtDur } from '../components/audio';
import { DOCTOR, patientFor } from '../components/demoData';
import { strings } from '../components/i18n';
import { getLevel } from '../components/levelBus';
import { fmtTime, useStore } from '../store';
import { Message, separatorFor } from './Messages';
import { ask, cancelRecording, stopRecording } from './patientFlow';

function Elapsed({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, []);
  return <>{fmtDur((performance.now() - since) / 1000)}</>;
}

function AskBar() {
  const lang = useStore((s) => s.lang);
  const rec = useStore((s) => s.patientRec);
  const sent = useStore((s) => !!s.sentPlan);
  const checkIn = useStore((s) => s.doses.some((d) => d.status === 'asked'));
  const ready = useStore((s) => s.config.ready);
  const err = useStore((s) => s.patientError);
  const s = strings(patientFor(lang).lang);
  const errLine = err && (
    <div data-testid="patient-error" className="flex items-center justify-center gap-2 pb-1.5 text-[11px] text-terracotta">
      <span>{err.text}</span>
      {err.retry && (
        <button data-testid="patient-retry" className="font-bold text-ink underline underline-offset-2" onClick={err.retry}>
          ↻ Try again
        </button>
      )}
    </div>
  );

  if (rec)
    return (
      <div className="inbar">
        <div className="rec">
          <button onClick={cancelRecording} aria-label="Discard">
            🗑
          </button>
          <span className="mono text-[12px] text-terracotta">
            ● <Elapsed since={rec.startedAt} />
          </span>
          <LiveWaveform bars={11} level={getLevel('patient')} seed={6} />
          <span className="whitespace-nowrap text-[11px] text-muted">{s.cancel}</span>
          <span className="flex-1" />
          <span className="bigmic">🎙</span>
        </div>
      </div>
    );

  return (
    <div className="inbar">
      {errLine}
      <button
        data-testid="patient-talk"
        className="talk"
        style={sent && ready ? undefined : { opacity: 0.35 }}
        disabled={!sent || !ready}
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          void ask('mic');
        }}
        onPointerUp={stopRecording}
        onPointerCancel={cancelRecording}
      >
        🎙 {ready ? (checkIn ? s.orSay : s.holdToAsk) : 'key not set'}
      </button>
    </div>
  );
}

export function PatientPhone() {
  const messages = useStore((s) => s.messages);
  const clock = useStore((s) => s.clock);
  const scroller = useRef<HTMLDivElement>(null);
  const ringing = messages[messages.length - 1]?.kind === 'reminder';

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const t = setTimeout(() => el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }), 60);
    return () => clearTimeout(t);
  }, [messages.length]);

  return (
    <PhoneFrame time={fmtTime(clock)} statusBg="var(--paper)">
      <div className="chathead">
        <span className="w-3 text-[15px]">‹</span>
        <span className="av">{DOCTOR.initials}</span>
        <div>
          <b className="text-[14px]">{DOCTOR.name}</b>
          <div className="flex items-center gap-1 text-[11px] text-muted">
            via <Mascot state="idle" size={16} className={ringing ? 'anim-ring' : ''} /> Sollu
          </div>
        </div>
      </div>
      <div ref={scroller} data-testid="patient-thread" className="chat-wall no-scrollbar flex min-h-0 flex-1 flex-col gap-[7px] overflow-y-auto px-2.5 py-2.5">
        {messages.map((m, i) => {
          const sep = separatorFor(m, messages[i - 1]);
          return (
            <Fragment key={m.id}>
              {sep && <span className="day">{sep}</span>}
              <Message m={m} />
            </Fragment>
          );
        })}
      </div>
      <AskBar />
    </PhoneFrame>
  );
}
