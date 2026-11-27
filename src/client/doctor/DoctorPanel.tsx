import { useState, type ReactNode } from 'react';
import { useStore, PATIENT, fmtClock, VISIT_AT } from '../store';
import { VisitTab } from './VisitTab';
import { FollowUpsTab, useFlagCount } from './FollowUpsTab';
import { useOnReset } from './useOnReset';
import { ShieldIcon } from './icons';

type Tab = 'visit' | 'followups';


export function DoctorPanel() {
  const [tab, setTab] = useState<Tab>('visit');
  const [consent, setConsent] = useState(false);
  const [consentNudge, setConsentNudge] = useState(false);
  const flags = useFlagCount();
  const phase = useStore((s) => s.phase);

  useOnReset(() => {
    setTab('visit');
    setConsent(false);
    setConsentNudge(false);
  });

  const nudgeConsent = () => {
    setConsentNudge(true);
    setTimeout(() => setConsentNudge(false), 1600);
  };

  return (
    <div className="flex min-h-[780px] flex-col text-neutral-900" style={{ fontFamily: "Inter, 'Noto Sans Tamil', system-ui, sans-serif" }}>
      {/* Patient bar */}
      <div className="border-b border-neutral-200 bg-white px-6 pt-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="grid h-11 w-11 place-items-center rounded-full bg-gradient-to-br from-teal-500 to-emerald-600 text-base font-semibold text-white shadow-sm">
              {PATIENT.name[0]}
            </div>
            <div>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <h2 className="text-lg font-semibold tracking-tight">{PATIENT.name}</h2>
                <span className="text-sm text-neutral-500">{PATIENT.age} y · F</span>
                <span className="font-medium text-neutral-400" lang="ta">
                  லக்ஷ்மி
                </span>
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                <Chip>Type 2 diabetes</Chip>
                <Chip>Hypertension</Chip>
                <Chip tone="teal">Speaks Tamil</Chip>
              </div>
            </div>
          </div>

          <div className="flex flex-col items-end gap-2">
            <div className="text-right text-xs text-neutral-500">
              <div className="font-medium text-neutral-700">Review visit · {fmtClock(VISIT_AT).split(' · ')[1]}</div>
              <div>Sugar and BP review · last HbA1c 8.1%</div>
            </div>
            <label
              className={`inline-flex cursor-pointer select-none items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                consent
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : consentNudge
                    ? 'animate-pulse border-amber-400 bg-amber-50 text-amber-900'
                    : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'
              }`}
            >
              <input
                type="checkbox"
                checked={consent}
                disabled={phase === 'listening'}
                onChange={(e) => setConsent(e.target.checked)}
                className="h-3.5 w-3.5 accent-emerald-600"
              />
              <ShieldIcon size={14} />
              {PATIENT.name} agreed to record this visit
            </label>
          </div>
        </div>

        {/* Tabs */}
        <nav className="mt-4 flex gap-6" role="tablist">
          <TabButton active={tab === 'visit'} onClick={() => setTab('visit')}>
            Visit
          </TabButton>
          <TabButton active={tab === 'followups'} onClick={() => setTab('followups')}>
            Follow-ups
            {flags > 0 && (
              <span className="ml-2 inline-grid h-5 min-w-[20px] place-items-center rounded-full bg-rose-500 px-1.5 text-[11px] font-bold text-white">
                {flags}
              </span>
            )}
          </TabButton>
        </nav>
      </div>

      <div className="flex-1 bg-neutral-50/50">
        {/* Keep the visit tab mounted so a running voice loop is not cut by a tab switch. */}
        <div className={tab === 'visit' ? '' : 'hidden'}>
          <VisitTab consent={consent} onNeedConsent={nudgeConsent} onShowFollowUps={() => setTab('followups')} />
        </div>
        {tab === 'followups' && <FollowUpsTab />}
      </div>
    </div>
  );
}

function Chip({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'teal' }) {
  return (
    <span
      className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
        tone === 'teal' ? 'bg-teal-50 text-teal-800' : 'bg-neutral-100 text-neutral-600'
      }`}
    >
      {children}
    </span>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`-mb-px inline-flex items-center border-b-2 pb-3 text-sm font-medium transition ${
        active ? 'border-teal-600 text-neutral-900' : 'border-transparent text-neutral-500 hover:text-neutral-800'
      }`}
    >
      {children}
    </button>
  );
}
