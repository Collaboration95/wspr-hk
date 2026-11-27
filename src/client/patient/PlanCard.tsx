// The plan message: one big-icon card per CONFIRMED medicine, plus the tests/follow-up card.
import type { FollowUpCard, MedicineCard, Plan, Timing } from '../../shared/types';
import { GlossText } from './GlossText';
import { Bell, Calendar, Flask, Moon, Plate, Speaker, Sun, SunHigh } from './icons';
import { say } from './voice';
import { usePatientUi } from './session';

const SLOTS: { t: Timing; ta: string; en: string; Icon: typeof Sun; on: string }[] = [
  { t: 'morning', ta: 'Kaalai', en: 'Morning', Icon: Sun, on: 'bg-amber-100 text-amber-600 ring-amber-300' },
  { t: 'afternoon', ta: 'Madhiyam', en: 'Afternoon', Icon: SunHigh, on: 'bg-orange-100 text-orange-600 ring-orange-300' },
  { t: 'night', ta: 'Iravu', en: 'Night', Icon: Moon, on: 'bg-indigo-100 text-indigo-600 ring-indigo-300' },
];

const TIMING_TA: Record<Timing, string> = { morning: 'kaalaiyila', afternoon: 'madhiyam', night: 'night-la' };
const FOOD = {
  before: { ta: 'Saapaattukku munnadi', en: 'Before food', say: 'saapaattukku munnadi' },
  after: { ta: 'Saapaattukku apram', en: 'After food', say: 'saapaattukku apram' },
  any: { ta: 'Eppo venaalum', en: 'Any time', say: '' },
} as const;

const doseWord = (n: number) => (n === 1 ? 'onnu' : n === 2 ? 'rendu' : n === 0.5 ? 'paadhi' : String(n));

export function medicineLine(m: MedicineCard): string {
  const parts = [
    `${m.name}${m.strengthMg ? ` ${m.strengthMg} mg` : ''}`,
    m.timing.map((t) => TIMING_TA[t]).join(', ') + ` ${doseWord(m.dose)}`,
    FOOD[m.food].say,
    m.durationDays ? `${m.durationDays} naal` : '',
  ];
  return parts.filter(Boolean).join(', ') + '.';
}

export function followUpLine(f: FollowUpCard): string {
  const bits: string[] = [];
  if (f.tests.length) bits.push(`${f.tests.join(', ')} edukkanum`);
  if (f.followUpInDays) bits.push(`${f.followUpInDays} naal kazhichu thirumba vaanga`);
  return bits.join('. ') + (bits.length ? '.' : '');
}

function MedCard({ m }: { m: MedicineCard }) {
  const speaking = usePatientUi((s) => s.speakingId === `med:${m.id}`);
  const food = FOOD[m.food];
  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[20px] font-bold leading-tight text-neutral-900">{m.name}</div>
          <div className="text-[15px] font-medium text-neutral-500">
            {m.strengthMg ? `${m.strengthMg} mg · ` : ''}
            {m.dose === 1 ? '1 maathirai' : `${m.dose} maathirai`} / time
          </div>
        </div>
        <button
          onClick={() => void say(medicineLine(m), `med:${m.id}`)}
          aria-label={`Hear ${m.name}`}
          className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${speaking ? 'animate-pulse bg-[#0b6e4f] text-white' : 'bg-emerald-50 text-[#0b6e4f]'}`}
        >
          <Speaker size={22} />
        </button>
      </div>

      <div className="mt-2.5 grid grid-cols-3 gap-1.5">
        {SLOTS.map(({ t, ta, en, Icon, on }) => {
          const active = m.timing.includes(t);
          return (
            <div
              key={t}
              className={`flex flex-col items-center rounded-xl py-2 ring-1 ${active ? on : 'bg-neutral-50 text-neutral-300 ring-neutral-200'}`}
              aria-label={`${en}: ${active ? `${m.dose} tablet` : 'none'}`}
            >
              <Icon size={28} />
              <div className={`mt-0.5 text-[14px] font-semibold ${active ? 'text-neutral-800' : 'text-neutral-400'}`}>{ta}</div>
              <div className={`text-[13px] font-bold ${active ? '' : 'text-neutral-300'}`}>{active ? `× ${m.dose}` : '—'}</div>
            </div>
          );
        })}
      </div>

      <div className="mt-2 flex gap-1.5">
        {m.food !== 'any' && (
          <div className="flex flex-1 items-center gap-2 rounded-xl bg-emerald-50 px-2.5 py-2 text-emerald-900">
            <div className="relative shrink-0">
              <Plate size={26} />
              <span className="absolute -right-1.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-emerald-700 px-1 text-[10px] font-bold text-white">
                {m.food === 'before' ? '←' : '→'}
              </span>
            </div>
            <div className="leading-tight">
              <div className="text-[14px] font-semibold">{food.ta}</div>
              <div className="text-[12px] text-emerald-800/70">{food.en}</div>
            </div>
          </div>
        )}
        {!!m.durationDays && (
          <div className="flex items-center gap-2 rounded-xl bg-sky-50 px-2.5 py-2 text-sky-900">
            <Calendar size={24} />
            <div className="leading-tight">
              <div className="text-[15px] font-bold">{m.durationDays} naal</div>
              <div className="text-[12px] text-sky-800/70">{m.durationDays} days</div>
            </div>
          </div>
        )}
      </div>

      {m.sourceText && (
        <div className="mt-2 border-t border-dashed border-neutral-200 pt-1.5 text-[13px] italic leading-snug text-neutral-500">
          Doctor: “<GlossText text={m.sourceText} />”
        </div>
      )}
    </div>
  );
}

function FollowCard({ f }: { f: FollowUpCard }) {
  const speaking = usePatientUi((s) => s.speakingId === 'med:followup');
  const line = followUpLine(f);
  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-3 shadow-sm">
      <div className="flex items-center justify-between">
        <div className="text-[17px] font-bold text-neutral-900">Test & thirumba varanum</div>
        {line && (
          <button
            onClick={() => void say(line, 'med:followup')}
            aria-label="Hear follow-up"
            className={`grid h-11 w-11 place-items-center rounded-full ${speaking ? 'animate-pulse bg-[#0b6e4f] text-white' : 'bg-emerald-50 text-[#0b6e4f]'}`}
          >
            <Speaker size={22} />
          </button>
        )}
      </div>
      <div className="mt-1.5 space-y-1.5">
        {f.tests.map((t) => (
          <div key={t} className="flex items-center gap-2.5 rounded-xl bg-rose-50 px-2.5 py-2 text-rose-900">
            <Flask size={24} />
            <span className="text-[16px] font-semibold">
              <GlossText text={t} />
            </span>
          </div>
        ))}
        {!!f.followUpInDays && (
          <div className="flex items-center gap-2.5 rounded-xl bg-sky-50 px-2.5 py-2 text-sky-900">
            <Calendar size={24} />
            <div className="leading-tight">
              <div className="text-[16px] font-semibold">{f.followUpInDays} naal kazhichu vaanga</div>
              <div className="text-[12px] text-sky-800/70">Review in {f.followUpInDays} days</div>
            </div>
          </div>
        )}
        <div className="flex items-center gap-2.5 rounded-xl bg-amber-50 px-2.5 py-2 text-amber-900">
          <Bell size={22} />
          <div className="text-[14px] font-medium leading-snug">Sollu ovvoru maathirai neraththulayum ungalai kekkum.</div>
        </div>
      </div>
    </div>
  );
}

export function PlanMessage({ plan }: { plan: Plan }) {
  const meds = plan.medicines.filter((m) => m.status === 'confirmed');
  const speaking = usePatientUi((s) => s.speakingId === 'plan:all');
  const all = [...meds.map(medicineLine), plan.followUp.status === 'confirmed' ? followUpLine(plan.followUp) : ''].join(' ');
  return (
    <div className="w-[300px] space-y-2">
      <div className="flex items-center justify-between px-1">
        <div className="text-[13px] font-semibold uppercase tracking-wide text-neutral-500">Ungal maathirai · {meds.length}</div>
        <button
          onClick={() => void say(all, 'plan:all')}
          className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[14px] font-semibold ${speaking ? 'bg-[#0b6e4f] text-white' : 'bg-white text-[#0b6e4f] shadow-sm'}`}
        >
          <Speaker size={16} /> Ellaam kelunga
        </button>
      </div>
      {meds.map((m) => (
        <MedCard key={m.id} m={m} />
      ))}
      {plan.followUp.status === 'confirmed' && (plan.followUp.tests.length > 0 || !!plan.followUp.followUpInDays) && <FollowCard f={plan.followUp} />}
    </div>
  );
}
