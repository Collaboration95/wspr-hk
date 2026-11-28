// Shared doctor-phone chrome: visit header, tab bar, small screen header.
import type { ReactNode } from 'react';
import { Mascot } from '../components/Mascot';
import type { DemoLang } from '../../shared/types';
import { DOCTOR, scriptFor, type DemoPatient } from '../components/demoData';
import { useStore } from '../store';

export function VisitHeader({ patient, sub, right, onBack }: { patient: DemoPatient; sub: string; right?: ReactNode; onBack?: () => void }) {
  return (
    <div className="chathead">
      <button onClick={onBack} aria-label="Back" className="w-3 text-left text-[15px]">
        ‹
      </button>
      <span className="av" style={{ background: patient.color }}>
        {patient.name[0]}
      </span>
      <div className="min-w-0">
        <b className="text-[14px]">
          {patient.name}, {patient.age}
        </b>
        <div className="truncate text-[11px] text-muted">{sub}</div>
      </div>
      <span className="flex-1" />
      {right}
    </div>
  );
}

export function TabBar() {
  const tab = useStore((s) => s.tab);
  const setTab = useStore((s) => s.setTab);
  const unseen = useStore((s) => s.flags.filter((f) => !f.seen).length);
  return (
    <nav className="tabbar">
      <button data-testid="tab-today" className={tab === 'today' ? 'on' : ''} onClick={() => setTab('today')}>
        {tab === 'today' && '● '}Today
      </button>
      <button data-testid="tab-followups" className={tab === 'followups' ? 'on' : ''} onClick={() => setTab('followups')}>
        {tab === 'followups' && '● '}Follow-ups {unseen > 0 && <b className="badge">{unseen}</b>}
      </button>
    </nav>
  );
}

export function TopBar({ children }: { children?: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <Mascot state="idle" size={28} />
      <span className="flex-1" />
      {children}
      <span className="av" style={{ width: 30, height: 30, background: 'var(--ink)' }} title={DOCTOR.name}>
        {DOCTOR.initials}
      </span>
    </div>
  );
}

/** "தமிழ் + English" etc., from the demo scripts. */
export const langLabel = (lang: DemoLang) => scriptFor(lang).label;
