import { useMemo } from 'react';
import { useStore, fmtClock, PATIENT } from '../store';
import type { DoseEvent, DoseStatus, Timing } from '../../shared/types';
import { AlertIcon, MoonIcon, NoonIcon, PillIcon, SunIcon } from './icons';

const GLYPH: Record<DoseStatus, { ch: string; cls: string; label: string }> = {
  taken: { ch: '✓', cls: 'bg-emerald-500 text-white border-emerald-500', label: 'Taken' },
  skipped: { ch: '✗', cls: 'bg-rose-500 text-white border-rose-500', label: 'Skipped' },
  not_yet: { ch: '…', cls: 'bg-amber-100 text-amber-800 border-amber-300', label: 'Not yet' },
  problem: { ch: '⚠', cls: 'bg-rose-100 text-rose-700 border-rose-400 ring-2 ring-rose-200', label: 'Problem' },
  upcoming: { ch: '○', cls: 'bg-white text-neutral-300 border-neutral-200', label: 'Upcoming' },
  asked: { ch: '●', cls: 'bg-teal-50 text-teal-600 border-teal-300', label: 'Asked, waiting' },
};

const TIMING_ICON: Record<Timing, typeof SunIcon> = { morning: SunIcon, afternoon: NoonIcon, night: MoonIcon };
const TIMING_ORDER: Timing[] = ['morning', 'afternoon', 'night'];
const DAYS = [0, 1, 2];

/** Number of doses that need the doctor's attention (shown as the tab badge). */
export function useFlagCount() {
  return useStore((s) => s.doses.filter((d) => d.status === 'problem').length);
}

function dayLabel(day: number) {
  return day === 0 ? 'Day 1 · visit' : `Day ${day + 1}`;
}

export function FollowUpsTab() {
  const doses = useStore((s) => s.doses);
  const plan = useStore((s) => s.plan);
  const clock = useStore((s) => s.clock);
  const messages = useStore((s) => s.messages);

  const rows = useMemo(() => {
    const byMed = new Map<string, { id: string; name: string; timing: Timing[]; doses: DoseEvent[] }>();
    for (const m of plan?.medicines ?? []) byMed.set(m.id, { id: m.id, name: m.name, timing: [...m.timing], doses: [] });
    for (const d of doses) {
      let r = byMed.get(d.medicineId);
      if (!r) {
        r = { id: d.medicineId, name: d.medicineName, timing: [], doses: [] };
        byMed.set(d.medicineId, r);
      }
      if (!r.timing.includes(d.timing)) r.timing.push(d.timing);
      r.doses.push(d);
    }
    for (const r of byMed.values()) r.timing.sort((a, b) => TIMING_ORDER.indexOf(a) - TIMING_ORDER.indexOf(b));
    return [...byMed.values()].filter((r) => r.timing.length);
  }, [doses, plan]);

  const due = doses.filter((d) => d.status !== 'upcoming');
  const taken = doses.filter((d) => d.status === 'taken').length;
  const answered = doses.filter((d) => ['taken', 'skipped', 'problem', 'not_yet'].includes(d.status)).length;
  const adherence = due.length ? Math.round((taken / due.length) * 100) : null;
  const flagged = doses.filter((d) => d.status === 'problem' || d.status === 'skipped').sort((a, b) => b.at - a.at);
  const next = doses.find((d) => d.status === 'upcoming');

  if (!doses.length) {
    return (
      <div className="grid min-h-[560px] place-items-center px-8 text-center">
        <div>
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-neutral-100 text-neutral-400">
            <PillIcon size={26} />
          </div>
          <h3 className="text-base font-semibold text-neutral-800">No follow-ups yet</h3>
          <p className="mx-auto mt-1 max-w-sm text-sm text-neutral-500">
            Once the plan is sent, Sollu checks in with {PATIENT.name} at every dose time and her answers show up here.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6">
      {/* Stat tiles */}
      <div className="grid grid-cols-4 gap-3">
        <Stat
          label="Adherence"
          value={adherence == null ? '—' : `${adherence}%`}
          sub={`${taken} of ${due.length} due doses taken`}
          tone={adherence == null ? 'neutral' : adherence >= 80 ? 'good' : adherence >= 50 ? 'warn' : 'bad'}
          bar={adherence}
        />
        <Stat label="Answered" value={`${answered}`} sub={`of ${doses.length} scheduled check-ins`} tone="neutral" />
        <Stat
          label="Flags"
          value={`${flagged.length}`}
          sub={flagged.length ? 'need your attention' : 'nothing to review'}
          tone={flagged.some((f) => f.status === 'problem') ? 'bad' : flagged.length ? 'warn' : 'good'}
        />
        <Stat
          label="Next check-in"
          value={next ? fmtClock(next.at).split(' · ')[1] : '—'}
          sub={next ? `${next.medicineName} · ${fmtClock(next.at).split(' · ')[0]}` : 'all done'}
          tone="neutral"
        />
      </div>

      {/* Timeline */}
      <section className="rounded-xl border border-neutral-200 bg-white shadow-sm">
        <header className="flex items-center justify-between border-b border-neutral-100 px-5 py-3">
          <div>
            <h3 className="text-sm font-semibold text-neutral-900">Adherence timeline</h3>
            <p className="text-xs text-neutral-500">First 3 days after the visit · now {fmtClock(clock)}</p>
          </div>
          <Legend />
        </header>
        <div className="overflow-x-auto px-5 py-4">
          <table className="w-full border-separate border-spacing-y-2 text-sm">
            <thead>
              <tr className="text-left text-[11px] font-medium uppercase tracking-wide text-neutral-400">
                <th className="w-48 pb-1 font-medium">Medicine</th>
                {DAYS.map((d) => (
                  <th key={d} className="pb-1 text-center font-medium">
                    {dayLabel(d)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="pr-3 align-middle">
                    <div className="font-medium text-neutral-900">{r.name}</div>
                    <div className="flex gap-1 text-neutral-400">
                      {r.timing.map((t) => {
                        const I = TIMING_ICON[t];
                        return <I key={t} size={12} />;
                      })}
                    </div>
                  </td>
                  {DAYS.map((day) => (
                    <td key={day} className="rounded-lg bg-neutral-50 px-2 py-2 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        {r.timing.map((t) => {
                          const d = r.doses.find((x) => x.day === day && x.timing === t);
                          return <DoseDot key={t} dose={d} timing={t} />;
                        })}
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Flags */}
      <section className="rounded-xl border border-neutral-200 bg-white shadow-sm">
        <header className="border-b border-neutral-100 px-5 py-3">
          <h3 className="text-sm font-semibold text-neutral-900">Flagged by the follow-up agent</h3>
          <p className="text-xs text-neutral-500">{PATIENT.name}'s own words, and what Sollu told her</p>
        </header>
        {flagged.length === 0 ? (
          <p className="px-5 py-6 text-sm text-neutral-500">No problems reported so far.</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {flagged.map((d) => {
              const audio = messages.find((m) => m.from === 'patient' && m.doseId === d.id && m.audioUrl)?.audioUrl;
              const problem = d.status === 'problem';
              return (
                <li key={d.id} className="flex gap-4 px-5 py-4">
                  <div
                    className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full ${
                      problem ? 'bg-rose-100 text-rose-600' : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    <AlertIcon size={17} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-neutral-900">{d.medicineName}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          problem ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {GLYPH[d.status].label}
                      </span>
                      <span className="text-xs text-neutral-400">
                        {dayLabel(d.day)} · {d.timing} dose · {fmtClock(d.at).split(' · ')[1]}
                      </span>
                    </div>
                    {d.patientWords && (
                      <blockquote className="mt-2 rounded-lg border-l-4 border-rose-300 bg-neutral-50 px-3 py-2 text-[15px] leading-relaxed text-neutral-900">
                        “{d.patientWords}”
                      </blockquote>
                    )}
                    {audio && <audio controls src={audio} className="mt-2 h-8 w-full max-w-xs" />}
                    {d.agentReply && (
                      <p className="mt-2 text-sm text-neutral-600">
                        <span className="mr-1 font-medium text-teal-700">Sollu replied:</span>
                        {d.agentReply}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function DoseDot({ dose, timing }: { dose?: DoseEvent; timing: Timing }) {
  if (!dose)
    return (
      <span title={`${timing}: before the visit`} className="grid h-7 w-7 place-items-center text-xs text-neutral-300">
        –
      </span>
    );
  const g = GLYPH[dose.status];
  const tip = `${timing} · ${g.label}${dose.patientWords ? ` · "${dose.patientWords}"` : ''}`;
  return (
    <span
      title={tip}
      className={`grid h-7 w-7 place-items-center rounded-full border text-[13px] font-bold leading-none transition-colors ${g.cls}`}
    >
      {g.ch}
    </span>
  );
}

function Legend() {
  const items: DoseStatus[] = ['taken', 'skipped', 'not_yet', 'problem', 'asked', 'upcoming'];
  return (
    <div className="hidden flex-wrap items-center gap-x-3 gap-y-1 md:flex">
      {items.map((s) => (
        <span key={s} className="inline-flex items-center gap-1 text-[11px] text-neutral-500">
          <span className={`grid h-4 w-4 place-items-center rounded-full border text-[9px] font-bold ${GLYPH[s].cls}`}>{GLYPH[s].ch}</span>
          {GLYPH[s].label}
        </span>
      ))}
    </div>
  );
}

function Stat({
  label,
  value,
  sub,
  tone,
  bar,
}: {
  label: string;
  value: string;
  sub: string;
  tone: 'good' | 'warn' | 'bad' | 'neutral';
  bar?: number | null;
}) {
  const color = { good: 'text-emerald-600', warn: 'text-amber-600', bad: 'text-rose-600', neutral: 'text-neutral-900' }[tone];
  const barColor = { good: 'bg-emerald-500', warn: 'bg-amber-500', bad: 'bg-rose-500', neutral: 'bg-neutral-400' }[tone];
  return (
    <div className="rounded-xl border border-neutral-200 bg-white px-4 py-3 shadow-sm">
      <div className="text-[11px] font-medium uppercase tracking-wide text-neutral-400">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tracking-tight ${color}`}>{value}</div>
      <div className="mt-0.5 truncate text-xs text-neutral-500">{sub}</div>
      {bar != null && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-neutral-100">
          <div className={`h-full rounded-full transition-all duration-500 ${barColor}`} style={{ width: `${bar}%` }} />
        </div>
      )}
    </div>
  );
}
