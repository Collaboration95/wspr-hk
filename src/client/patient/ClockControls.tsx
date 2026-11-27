// Demo controls under the phone: fast-forward the simulated clock so the follow-up agent rings.
import { TIMING_MIN } from '../../shared/followup';
import { useStore } from '../store';
import { dayLabel, fmtTime, ringForDue, usePatientUi } from './session';
import { Clock } from './icons';

const DAY = 1440;

/** Next occurrence of a time of day strictly after `now`. */
const nextAt = (now: number, minOfDay: number) => {
  const t = Math.floor(now / DAY) * DAY + minOfDay;
  return t > now ? t : t + DAY;
};

export function ClockControls() {
  const clock = useStore((s) => s.clock);
  const doses = useStore((s) => s.doses);
  const sent = useStore((s) => s.messages.some((m) => m.kind === 'plan'));
  const inCall = usePatientUi((s) => s.calls.length > 0);
  const advanceTo = useStore((s) => s.advanceTo);
  const enqueue = usePatientUi((s) => s.enqueue);

  const upcoming = doses.filter((d) => d.status === 'upcoming').sort((a, b) => a.at - b.at);
  const next = upcoming[0];
  const day2Morning = clock < DAY + TIMING_MIN.morning ? DAY + TIMING_MIN.morning : nextAt(clock, TIMING_MIN.morning);
  // Day 3, just before the morning dose: the understanding check rings instead of a dose call.
  const day3At = 2 * DAY + TIMING_MIN.morning - 30;

  const go = (minutes: number, day3 = false) => {
    const due = advanceTo(Math.max(clock, minutes));
    // Skipped-over doses stay 'asked' and show in the chat as missed check-ins with a call-back button.
    if (day3) enqueue({ type: 'day3' });
    else ringForDue(due);
  };

  const off = !sent || inCall;
  const btn =
    'flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold text-neutral-700 transition hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <div className="mt-4 w-[380px] rounded-2xl border border-neutral-200 bg-white/90 p-2 shadow-sm backdrop-blur">
      <div className="flex items-center justify-between px-1.5 pb-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
          <Clock size={13} /> Simulated clock
        </div>
        <div className="text-[13px] font-semibold tabular-nums text-ink">
          {dayLabel(clock)} · {fmtTime(clock)}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-1 border-t border-neutral-100 pt-1.5">
        <button
          className={btn}
          disabled={off || !next}
          onClick={() => next && go(next.at)}
          title={next ? `${next.medicineName} · ${dayLabel(next.at)} ${fmtTime(next.at)}` : 'No upcoming dose'}
        >
          ⏩ Next dose{next ? <span className="font-normal text-neutral-400">· {fmtTime(next.at)}</span> : null}
        </button>
        <button className={btn} disabled={off} onClick={() => go(nextAt(clock, 21 * 60))}>
          ⏩ 9:00 PM
        </button>
        <button className={btn} disabled={off} onClick={() => go(day2Morning)}>
          ⏩ Day 2 morning
        </button>
        <button className={btn} disabled={off} onClick={() => go(day3At, true)}>
          ⏩ Day 3 check
        </button>
      </div>
      {!sent && <div className="px-1.5 pt-1 text-[11px] text-neutral-400">Enabled after the doctor sends the plan.</div>}
    </div>
  );
}
