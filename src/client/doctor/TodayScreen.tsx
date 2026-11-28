// D1 · Today: patient list, ● Start visit (real mic), tab bar.
// The patient in the room follows the page's language switcher (one persona per language mix).
import { PATIENTS, patientFor } from '../components/demoData';
import { useStore } from '../store';
import { TabBar, TopBar } from './parts';
import { startVisit } from './visitFlow';

export function TodayScreen() {
  const lang = useStore((s) => s.lang);
  const sent = useStore((s) => !!s.sentPlan);
  const err = useStore((s) => s.doctorError);
  const ready = useStore((s) => s.config.ready);
  const active = patientFor(lang);

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 px-3.5 pt-1.5">
        <TopBar>
          <span className="chip">🌐 {active.langLabel}</span>
        </TopBar>
        <div className="text-[28px] font-bold leading-[1.1]">Today</div>
        {PATIENTS.map((p) => {
          const on = p.id === active.id;
          const done = on && sent;
          return (
            <div key={p.id} data-testid={on ? 'today-active-patient' : undefined} className="card plist" style={on ? { borderColor: 'var(--ink)' } : { opacity: 0.7 }}>
              <span className="av" style={{ background: p.color }}>
                {p.name[0]}
              </span>
              <div className="flex-1">
                <b>
                  {p.name}, {p.age}
                </b>
                <div className="text-[12px] text-muted">
                  {p.conditions} · {p.langLabel}
                </div>
              </div>
              {done ? (
                <span className="mono text-[11px] font-semibold text-leaf">✓ Sent</span>
              ) : (
                <span className={`mono text-[12px] ${on ? '' : 'text-muted'}`}>{p.slot}</span>
              )}
            </div>
          );
        })}
        <div className="flex-1" />
        {err && <div className="text-center text-[11px] text-terracotta">{err}</div>}
        <button data-testid="start-visit" className="pill dark mb-3" onClick={() => startVisit('mic')} disabled={sent || !ready}>
          <span className="text-terracotta">●</span> Start visit · {ready ? active.name : 'key not set'}
        </button>
      </div>
      <TabBar />
    </>
  );
}
