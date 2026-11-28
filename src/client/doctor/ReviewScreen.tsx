// D3 · Review (variant A, all cards open): med cards with round steppers, ☀◐☾ pills, after/before,
// amber pick chips for an unsure name, tests & review, ▶ Visit replay, ● Fix (hold) + Send.
import type { Food, MedicineCard, Timing } from '../../shared/types';
import { ClipChip } from '../components/VoiceBubble';
import { LiveWaveform } from '../components/Waveform';
import { fmtDur } from '../components/audio';
import { clipFor } from '../components/brainBridge';
import { patientFor } from '../components/demoData';
import { getLevel } from '../components/levelBus';
import { useStore } from '../store';
import { VisitHeader } from './parts';
import { cancelFix, discardVisit, endFix, startFix } from './visitFlow';

const TIMINGS: [Timing, string][] = [
  ['morning', '☀'],
  ['afternoon', '◐'],
  ['night', '☾'],
];
const NEXT_FOOD: Record<Food, Food> = { any: 'after', after: 'before', before: 'any' };
const DAYS = [5, 7, 14, 30, 60, 90];

function MedCard({ m }: { m: MedicineCard }) {
  const update = useStore((s) => s.updateMedicine);
  const pick = useStore((s) => s.pickCandidate);
  const visit = useStore((s) => s.visit);
  const clip = clipFor(m.sourceText, m.sourceSpan, visit);

  if (m.status === 'amber')
    return (
      <div className="card amber anim-rise" style={{ padding: '9px 10px' }}>
        <div className="flex flex-wrap items-center gap-1.5">
          <b className="text-terracotta">{m.name.replace(/\?$/, '')}?</b>
          {m.candidates.map((c, i) => (
            <button key={c} className={`chip ${i === 0 ? 'dark' : ''}`} onClick={() => pick(m.id, c)}>
              {c}
            </button>
          ))}
          <span className="flex-1" />
          <ClipChip clip={clip} compact />
        </div>
      </div>
    );

  const toggleTiming = (t: Timing) => {
    const has = m.timing.includes(t);
    const next = has ? m.timing.filter((x) => x !== t) : [...m.timing, t];
    if (next.length) update(m.id, { timing: TIMINGS.map(([k]) => k).filter((k) => next.includes(k)) });
  };
  const cycleDays = () => {
    const i = DAYS.findIndex((d) => d >= (m.durationDays ?? 0));
    update(m.id, { durationDays: DAYS[(i + 1) % DAYS.length] });
  };

  return (
    <div data-testid="med-card" className={`card anim-rise ${m.status === 'red' ? 'red' : ''}`} style={{ padding: '9px 10px' }}>
      <div className="flex items-center justify-between gap-2">
        <b>
          {m.name} {m.strengthMg != null && <span className="mono font-normal">{m.strengthMg} mg</span>}
        </b>
        <ClipChip clip={clip} compact />
      </div>
      <div className="mt-[7px] flex flex-wrap items-center gap-[5px]">
        <span className="stp">
          <button onClick={() => update(m.id, { dose: Math.max(0.5, m.dose - (m.dose > 1 ? 1 : 0.5)) })} aria-label="Less">
            −
          </button>
          {m.dose === 0.5 ? '½' : m.dose}
          <button onClick={() => update(m.id, { dose: m.dose < 1 ? 1 : m.dose + 1 })} aria-label="More">
            +
          </button>
        </span>
        {TIMINGS.map(([t, icon]) => (
          <button key={t} className={`tp ${m.timing.includes(t) ? 'on' : ''}`} onClick={() => toggleTiming(t)} aria-label={t}>
            {icon}
          </button>
        ))}
        {m.food !== 'any' ? (
          <button className="tp on" onClick={() => update(m.id, { food: NEXT_FOOD[m.food] })}>
            {m.food}
          </button>
        ) : (
          m.durationDays != null && (
            <button className="tp" onClick={cycleDays}>
              {m.durationDays}d
            </button>
          )
        )}
      </div>
      {m.status === 'red' && m.issues[0] && <div className="mt-1.5 text-[11.5px] font-semibold text-terracotta">{m.issues[0]}</div>}
      {m.sourceText && (
        <div className="mt-1.5 truncate text-[11px] text-muted">
          <span className="tag text-ink">{m.sourceText}</span>
        </div>
      )}
    </div>
  );
}

/** Hold and say a medicine the brain missed (or the first one, when it heard none). */
function SayMedicine({ empty }: { empty: boolean }) {
  const on = useStore((s) => s.fixing === 'add');
  return (
    <button
      data-testid="say-medicine"
      className="card flex select-none items-center justify-center gap-2 text-[12.5px] font-semibold"
      style={{
        padding: empty ? '18px 10px' : '9px 10px',
        borderStyle: on ? 'solid' : 'dashed',
        touchAction: 'none',
        ...(on ? { background: 'var(--voice)', borderColor: 'var(--voice-ink)' } : { color: empty ? 'var(--ink)' : 'var(--muted)' }),
      }}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        startFix('add');
      }}
      onPointerUp={endFix}
      onPointerCancel={cancelFix}
    >
      {on ? <LiveWaveform bars={9} height={16} barWidth={2.4} gap={2} level={getLevel('doctor')} /> : empty ? '+ say a medicine' : '+ say another medicine'}
    </button>
  );
}

export function ReviewScreen() {
  const lang = useStore((s) => s.lang);
  const plan = useStore((s) => s.plan);
  const visit = useStore((s) => s.visit);
  const fixing = useStore((s) => s.fixing === 'fix');
  const err = useStore((s) => s.doctorError);
  const canSend = useStore((s) => s.canSend());
  const send = useStore((s) => s.send);
  const updateFU = useStore((s) => s.updateFollowUp);
  const patient = patientFor(lang);
  if (!plan) return null;
  const fu = plan.followUp;
  const days = fu.followUpInDays;
  const fuLabel = days == null ? '—' : days % 7 === 0 ? `${days / 7} wk` : `${days}d`;
  const stepFU = (dir: 1 | -1) => {
    const STEPS = [1, 2, 3, 5, 7, 14, 21, 28, 42, 56, 84];
    const d = days ?? 7;
    const i = dir > 0 ? STEPS.findIndex((x) => x > d) : STEPS.length - 1 - [...STEPS].reverse().findIndex((x) => x < d);
    if (i >= 0 && i < STEPS.length) updateFU({ followUpInDays: STEPS[i] });
  };

  return (
    <>
      <VisitHeader
        patient={patient}
        sub={`Visit · ${patient.slot} · ${fmtDur(visit?.durationSec ?? 0)}`}
        onBack={discardVisit}
        right={visit && <ClipChip clip={{ src: visit.audioUrl, duration: visit.durationSec }} label="Visit" />}
      />
      <div data-testid="doctor-review" className="flex min-h-0 flex-1 flex-col gap-2 px-3.5 pb-3.5 pt-1.5">
        <div className="no-scrollbar -mx-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1">
          <div className="sec">Medicines</div>
          {plan.medicines.map((m) => (
            <MedCard key={m.id} m={m} />
          ))}
          <SayMedicine empty={!plan.medicines.length} />
          {err && <div className="text-[11px] text-terracotta">{err}</div>}
          {(fu.tests.length > 0 || days != null) && (
            <>
              <div className="sec">Tests &amp; review</div>
              <div data-testid="followup-card" className="card flex items-center gap-2 text-[12.5px]" style={{ padding: '9px 10px' }}>
                🧪 {fu.tests.map((t) => t[0].toUpperCase() + t.slice(1)).join(', ') || 'Review'}
                <span className="flex-1" />
                <span className="stp">
                  <button onClick={() => stepFU(-1)} aria-label="Sooner">
                    −
                  </button>
                  {fuLabel}
                  <button onClick={() => stepFU(1)} aria-label="Later">
                    +
                  </button>
                </span>
              </div>
            </>
          )}
        </div>
        <div className="flex gap-2">
          <button
            className="pill line flex-1 select-none"
            style={{ padding: '12px 8px', touchAction: 'none', ...(fixing ? { background: 'var(--voice)', borderColor: 'var(--voice-ink)' } : {}) }}
            onPointerDown={(e) => {
              (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
              startFix('fix');
            }}
            onPointerUp={endFix}
            onPointerCancel={cancelFix}
          >
            {fixing ? <LiveWaveform bars={9} height={16} barWidth={2.4} gap={2} level={getLevel('doctor')} /> : <><span className="text-terracotta">●</span> Fix</>}
          </button>
          <button data-testid="doctor-send" className="pill dark" style={{ flex: 2.2 }} disabled={!canSend} onClick={() => send()}>
            Send →
          </button>
        </div>
      </div>
    </>
  );
}
