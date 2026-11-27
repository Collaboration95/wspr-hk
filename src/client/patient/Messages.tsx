// Patient thread messages: doctor voice note, prescription slip, Sollu lines, answers,
// check-in with big tiles, logged/flagged reply, thank-you with a day strip.
import { useEffect, useRef, type ReactNode } from 'react';
import type { ChatMessage, MedicineCard, Plan } from '../../shared/types';
import { Mascot } from '../components/Mascot';
import { ClipChip, VoiceBubble } from '../components/VoiceBubble';
import { playClip, usePlayerKey } from '../components/audio';
import { clipFor } from '../components/brainBridge';
import { DOCTOR, patientFor, problemClause } from '../components/demoData';
import { TIMING_ICON, strings, type PatientStrings } from '../components/i18n';
import { dayLabel, fmtTimeAmPm, useStore } from '../store';
import { tapTile } from './patientFlow';

const Ts = ({ at }: { at: number }) => <span className="ts">{fmtTimeAmPm(at)}</span>;

function Sollu({ mascot = 'idle', children, wide, testId, tone }: { mascot?: 'idle' | 'happy'; children: ReactNode; wide?: boolean; testId?: string; tone?: string }) {
  return (
    <div data-testid={testId} data-tone={tone} className="msg anim-rise">
      <Mascot state={mascot} size={26} />
      <div className="bub" style={wide ? { width: '100%' } : undefined}>
        {children}
      </div>
    </div>
  );
}

const medTitle = (m: MedicineCard) => `${m.name}${m.strengthMg != null ? ` ${m.strengthMg}` : ''}`;
function medSub(m: MedicineCard, s: PatientStrings) {
  const when = m.timing.map((t) => s.timing[t]).join(' + ');
  return m.food !== 'any' ? `${when} · ${s.food[m.food]}` : `${when} · ${s.tablets(m.dose)}`;
}

function Slip({ plan, at }: { plan: Plan; at: number }) {
  const lang = useStore((st) => st.lang);
  const visit = useStore((st) => st.sentVisit);
  const s = strings(patientFor(lang).lang);
  const days = Math.max(0, ...plan.medicines.map((m) => m.durationDays ?? 0));
  const fu = plan.followUp;
  return (
    <div data-testid="msg-plan-slip" className="slip anim-rise">
      <div className="rx">
        <span>{s.medicine}</span>
        {days > 0 && <span>{s.days(days)}</span>}
      </div>
      {plan.medicines.map((m) => (
        <div key={m.id} className="medline">
          <span className="ico">{m.timing.map((t) => TIMING_ICON[t]).join('')}</span>
          <div className="min-w-0 flex-1">
            <b>{medTitle(m)}</b>
            <div className="text-[12px] text-muted">{medSub(m, s)}</div>
          </div>
          <ClipChip clip={clipFor(m.sourceText, m.sourceSpan, visit)} compact />
        </div>
      ))}
      {fu.tests.map((t) => (
        <div key={t} className="medline">
          <span className="ico">🧪</span>
          <div className="flex-1">
            <b>{t[0].toUpperCase() + t.slice(1)}</b>
            <div className="text-[12px] text-muted">{fu.followUpInDays === 7 ? s.nextWeek : fu.followUpInDays ? s.inDays(fu.followUpInDays) : ''}</div>
          </div>
          <ClipChip clip={clipFor(fu.sourceText, fu.sourceSpan, visit)} compact />
        </div>
      ))}
      <Ts at={at} />
    </div>
  );
}

function DayStrip() {
  const doses = useStore((st) => st.doses);
  const days = [0, 1, 2].map((d) => {
    const ds = doses.filter((x) => x.day === d);
    const taken = ds.filter((x) => x.status === 'taken').length;
    return { d, frac: ds.length ? taken / ds.length : 0 };
  });
  return (
    <div className="strip" style={{ width: 170 }}>
      {days.map(({ d, frac }) => (
        <span key={d}>
          <i style={{ background: frac >= 1 ? 'var(--leaf)' : frac > 0 ? `linear-gradient(90deg,var(--leaf) ${frac * 100}%,var(--line) ${frac * 100}%)` : undefined }} />
          {dayLabel(d)}
        </span>
      ))}
    </div>
  );
}

function streak(doses: ReturnType<typeof useStore.getState>['doses']): number {
  let n = 0;
  for (let d = 0; d < 3; d++) {
    const ds = doses.filter((x) => x.day === d);
    if (ds.length && ds.every((x) => x.status === 'taken')) n++;
    else break;
  }
  return n;
}

/** The problem phrase from her words: the clause after "ஆனா"/"ಆದ್ರೆ", minus "கொஞ்சம்". */
const problemPhrase = (words: string) => problemClause(words).replace(/^(கொஞ்சம்|ಸ್ವಲ್ಪ)\s+/, '');

function Reminder({ m }: { m: ChatMessage }) {
  const lang = useStore((st) => st.lang);
  const dose = useStore((st) => st.doses.find((d) => d.id === m.doseId));
  const plan = useStore((st) => st.sentPlan);
  const visit = useStore((st) => st.sentVisit);
  const s = strings(patientFor(lang).lang);
  const med = plan?.medicines.find((x) => x.id === dose?.medicineId);
  const clip = med ? clipFor(med.sourceText, med.sourceSpan, visit) : { duration: 3 };
  const key = usePlayerKey('rem');
  const played = useRef(false);
  // The check-in plays the doctor's own clip as it arrives (never a synthetic voice).
  useEffect(() => {
    if (played.current || dose?.status !== 'asked') return;
    played.current = true;
    const t = setTimeout(() => playClip(key, clip), 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!dose || !med) return null;
  const st = dose.status;
  const tile = (k: 'taken' | 'later' | 'problem', e: string, label: string, on: string) => (
    <button
      data-testid={`tile-${k}`}
      className={`tile ${(k === 'taken' && st === 'taken') || (k === 'later' && st === 'not_yet') || (k === 'problem' && st === 'problem') ? on : ''}`}
      style={st !== 'asked' && !((k === 'taken' && st === 'taken') || (k === 'later' && st === 'not_yet') || (k === 'problem' && st === 'problem')) ? { opacity: 0.45 } : undefined}
      disabled={st !== 'asked'}
      onClick={() => tapTile(dose.id, k)}
    >
      <span className="e">{e}</span>
      {label}
    </button>
  );
  return (
    <Sollu wide testId="msg-reminder">
      <b>{s.tabletTime(dose.timing)}</b>
      <br />
      <span className="text-[12.5px]">
        {medTitle(med)} · {med.food !== 'any' ? s.food[med.food] : s.tablets(med.dose)}
      </span>
      <div className="my-[7px]">
        <ClipChip clip={clip} slowChip seedKey={med.id} />
      </div>
      <b className="text-[17px]">{s.takenQ}</b>
      <div className="tiles">
        {tile('taken', '✓', s.tiles.taken, 'yes')}
        {tile('later', '⏰', s.tiles.later, 'later')}
        {tile('problem', '⚠', s.tiles.problem, 'warn')}
      </div>
      <Ts at={m.at} />
    </Sollu>
  );
}

function CallChips() {
  return (
    <div className="mt-2 flex gap-1.5">
      <a className="chip dark" href="#clinic" onClick={(e) => e.preventDefault()}>
        📞 Clinic
      </a>
      <a className="chip" href="#108" onClick={(e) => e.preventDefault()} style={{ borderColor: 'var(--terracotta)', color: 'var(--terracotta)' }}>
        🚑 108
      </a>
    </div>
  );
}

export function Message({ m }: { m: ChatMessage }) {
  const lang = useStore((st) => st.lang);
  const plan = useStore((st) => st.sentPlan);
  const visit = useStore((st) => st.sentVisit);
  const doses = useStore((st) => st.doses);
  const s = strings(patientFor(lang).lang);

  if (m.from === 'doctor' && m.kind === 'voice') {
    const t = m.text ?? '';
    const short = t.length > 64 ? t.slice(0, 62).replace(/\s+\S*$/, '') + '…' : t;
    return <VoiceBubble testId="msg-doctor-voice" clip={{ src: m.audioUrl, duration: m.durationSec ?? 10 }} transcript={short} time={fmtTimeAmPm(m.at)} seedKey="doc" />;
  }
  if (m.kind === 'plan') return plan ? <Slip plan={plan} at={m.at} /> : null;
  if (m.from === 'patient' && m.kind === 'voice')
    return (
      <VoiceBubble
        testId="msg-patient-voice"
        me
        clip={{ src: m.audioUrl, start: m.audioStart, duration: m.durationSec ?? 3 }}
        transcript={m.text}
        quoteTranscript
        time={fmtTimeAmPm(m.at)}
        slowChip={false}
        bars={20}
        seedKey={m.id}
      />
    );
  if (m.kind === 'reminder') return <Reminder m={m} />;
  if (m.kind === 'answer') {
    if (m.tone === 'answer') {
      const med = plan?.medicines.find((x) => x.id === m.medicineId);
      if (!med) return null;
      return (
        <Sollu mascot="happy" testId="msg-answer" tone="answer">
          <b>
            {med.timing.map((t) => TIMING_ICON[t]).join('')} {med.name} · {med.food !== 'any' ? s.food[med.food] : s.timing[med.timing[0]]}
          </b>
          <div className="my-1.5">
            <ClipChip testId="answer-doctor-clip" clip={clipFor(med.sourceText, m.span ?? med.sourceSpan, visit)} seedKey={med.id + 'a'} />
          </div>
          <span className="text-[11.5px] text-muted">
            {DOCTOR.short}: "{med.sourceText.replace(/[.,]+$/, '')}"
          </span>
          <Ts at={m.at} />
        </Sollu>
      );
    }
    if (m.tone === 'emergency')
      return (
        <Sollu testId="msg-answer" tone="emergency">
          <b className="text-terracotta">{s.emergency}</b>
          <CallChips />
          <Ts at={m.at} />
        </Sollu>
      );
    return (
      <Sollu testId="msg-answer" tone="refer">
        {s.callClinic}
        <div className="mt-2 flex gap-1.5">
          <a className="chip dark" href="#clinic" onClick={(e) => e.preventDefault()}>
            📞 Clinic
          </a>
        </div>
        <Ts at={m.at} />
      </Sollu>
    );
  }
  if (m.kind === 'logged') {
    const med = plan?.medicines.find((x) => doses.find((d) => d.id === m.doseId)?.medicineId === x.id);
    return (
      <Sollu testId="msg-logged">
        {m.taken && med && (
          <>
            <span className="font-bold text-leaf">{s.takenLogged(med.name)}</span>
            <br />
          </>
        )}
        {m.problem && problemPhrase(m.problem)}: <b>{s.toldDoctor}</b>
        <br />
        <span className="text-[12.5px]">{s.callIfWorse}</span>
        <CallChips />
        <Ts at={m.at} />
      </Sollu>
    );
  }
  if (m.kind === 'thanks') {
    const n = streak(doses);
    return (
      <Sollu mascot="happy">
        {s.thanks}
        {n >= 2 && <b className="ml-1 text-leaf">{s.onTime(n)}</b>}
        <DayStrip />
        <Ts at={m.at} />
      </Sollu>
    );
  }
  return (
    <Sollu mascot={m.mascot}>
      {m.text}
      <Ts at={m.at} />
    </Sollu>
  );
}

/** Day/time separators like the design board: "Today", then "9:00 PM" before check-ins. */
export function separatorFor(m: ChatMessage, prev: ChatMessage | undefined): string | null {
  const day = Math.floor(m.at / 1440);
  const prevDay = prev ? Math.floor(prev.at / 1440) : -1;
  if (m.kind === 'reminder') return day === 0 ? fmtTimeAmPm(m.at) : `${dayLabel(day)} · ${fmtTimeAmPm(m.at)}`;
  if (day !== prevDay) return day === 0 ? 'Today' : dayLabel(day);
  return null;
}
