// D1 · Today: patient list, ● Start visit (real mic), tab bar.
import { PATIENTS, patientFor } from '../components/demoData';
import { useStore } from '../store';
import { LANG_LABEL, TabBar, TopBar } from './parts';
import { startVisit } from './visitFlow';

export function TodayScreen() {
  const lang = useStore((s) => s.lang);
  const setLang = useStore((s) => s.setLang);
  const sent = useStore((s) => !!s.sentPlan);
  const err = useStore((s) => s.doctorError);
  const active = patientFor(lang);
  const date = new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 px-3.5 pt-1.5">
        <TopBar>
          <span className="chip">🌐 {lang === 'auto' ? 'Auto' : LANG_LABEL[lang].split(' ')[0]}</span>
        </TopBar>
        <div>
          <div className="text-[28px] font-bold leading-[1.1]">Today</div>
          <div className="mt-0.5 text-[12.5px] text-muted">{date} · 12 patients</div>
        </div>
        {PATIENTS.map((p) => {
          const on = p.id === active.id;
          const done = on && sent;
          return (
            <button
              key={p.id}
              className="card plist"
              style={on ? { borderColor: 'var(--ink)' } : undefined}
              onClick={() => p.lang === 'kn' ? setLang('kn') : p.id === 'p1' && lang === 'kn' && setLang('ta')}
            >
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
            </button>
          );
        })}
        <div className="flex-1" />
        {err && <div className="text-center text-[11px] text-terracotta">{err}</div>}
        <button className="pill dark" onClick={() => startVisit('mic')} disabled={sent}>
          <span className="text-terracotta">●</span> Start visit · {active.name}
        </button>
        <div className="-mt-1 mb-2 text-center text-[10.5px] text-muted">Recorded with {active.name}'s consent</div>
      </div>
      <TabBar />
    </>
  );
}
