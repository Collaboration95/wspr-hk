// Demo clock under the patient phone: fast-forward to the night check-in, Day 2, Day 3.
import { NIGHT, dayLabel, fmtTimeAmPm, useStore } from '../store';

const STOPS = [
  { label: '9 PM', at: NIGHT },
  { label: 'Day 2', at: 1440 + NIGHT },
  { label: 'Day 3', at: 2 * 1440 + NIGHT },
];

export function ClockControls() {
  const clock = useStore((s) => s.clock);
  const sent = useStore((s) => !!s.sentPlan);
  const busy = useStore((s) => !!s.patientRec);
  const advance = useStore((s) => s.advanceTo);
  const day = Math.floor(clock / 1440);
  return (
    <div className="flex items-center gap-2 rounded-full border-1.5 border-line bg-paper py-1.5 pl-3.5 pr-1.5" title="Demo clock">
      <span className="mono flex flex-col whitespace-nowrap text-[11px] font-semibold leading-tight tabular-nums">
        <span className="text-[9px] font-normal uppercase tracking-[0.12em] text-muted">{dayLabel(day)}</span>
        {fmtTimeAmPm(clock)}
      </span>
      <span className="flex-1" />
      <div className="flex rounded-full bg-sheet p-[3px]">
        {STOPS.map((s) => {
          const past = clock >= s.at;
          return (
            <button
              key={s.label}
              data-testid={`clock-${s.label.toLowerCase().replace(/\s+/g, '')}`}
              disabled={!sent || past || busy}
              onClick={() => advance(s.at)}
              className={`whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-semibold transition ${
                past ? 'bg-paper text-ink shadow-[0_1px_2px_rgba(0,0,0,.08)]' : 'text-muted hover:text-ink disabled:hover:text-muted'
              } disabled:cursor-default`}
            >
              {past ? '✓ ' : '» '}
              {s.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
