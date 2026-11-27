import { useEffect, useState, type ReactNode } from 'react';
import type { CardStatus, Food, FollowUpCard, MedicineCard, Timing } from '../../shared/types';
import {
  AlertIcon,
  CalendarIcon,
  CheckIcon,
  EditIcon,
  FlaskIcon,
  MoonIcon,
  NoonIcon,
  PillIcon,
  PlateIcon,
  SunIcon,
} from './icons';

export const TIMINGS: { key: Timing; label: string; ta: string; Icon: typeof SunIcon }[] = [
  { key: 'morning', label: 'Morning', ta: 'kaalai', Icon: SunIcon },
  { key: 'afternoon', label: 'Afternoon', ta: 'madhiyam', Icon: NoonIcon },
  { key: 'night', label: 'Night', ta: 'raathri', Icon: MoonIcon },
];

const FOOD_LABEL: Record<Food, string> = { before: 'Before food', after: 'After food', any: 'With or without food' };

const SHELL: Record<CardStatus, string> = {
  unconfirmed: 'border-neutral-200 bg-white',
  amber: 'border-amber-300 bg-amber-50/40',
  red: 'border-rose-300 bg-rose-50/40',
  confirmed: 'border-emerald-300 bg-emerald-50/30',
};

export function StatusBadge({ status }: { status: CardStatus }) {
  const map: Record<CardStatus, { cls: string; label: string; icon?: ReactNode }> = {
    unconfirmed: { cls: 'bg-neutral-100 text-neutral-600', label: 'To confirm' },
    amber: { cls: 'bg-amber-100 text-amber-800', label: 'Check name', icon: <AlertIcon size={12} /> },
    red: { cls: 'bg-rose-100 text-rose-700', label: 'Check dose', icon: <AlertIcon size={12} /> },
    confirmed: { cls: 'bg-emerald-100 text-emerald-700', label: 'Confirmed', icon: <CheckIcon size={12} strokeWidth={3} /> },
  };
  const m = map[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${m.cls}`}>
      {m.icon}
      {m.label}
    </span>
  );
}

interface CommonProps {
  active: boolean;
  onHover(on: boolean): void;
  onConfirm(): void;
}

function Shell({
  status,
  active,
  onHover,
  children,
}: {
  status: CardStatus;
  active: boolean;
  onHover(on: boolean): void;
  children: ReactNode;
}) {
  return (
    <div
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      className={`relative rounded-xl border p-4 shadow-sm transition-all duration-200 ${SHELL[status]} ${
        active ? 'ring-2 ring-teal-500 ring-offset-2 shadow-md' : 'hover:shadow-md'
      }`}
    >
      {active && (
        <span className="absolute -top-2.5 right-4 rounded-full bg-teal-600 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white shadow">
          Reading back
        </span>
      )}
      {children}
    </div>
  );
}

function Issues({ status, issues }: { status: CardStatus; issues: string[] }) {
  if (!issues.length || status === 'confirmed') return null;
  const red = status === 'red';
  return (
    <ul className={`mt-3 space-y-1 rounded-lg px-3 py-2 text-xs ${red ? 'bg-rose-100/70 text-rose-800' : 'bg-amber-100/70 text-amber-900'}`}>
      {issues.map((i, k) => (
        <li key={k} className="flex gap-1.5">
          <AlertIcon size={13} className="mt-px shrink-0" />
          <span>{i}</span>
        </li>
      ))}
    </ul>
  );
}

function Actions({ status, onConfirm, onEdit }: { status: CardStatus; onConfirm(): void; onEdit(): void }) {
  return (
    <div className="mt-4 flex items-center justify-end gap-2">
      <button
        onClick={onEdit}
        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800"
      >
        <EditIcon size={13} /> Edit
      </button>
      {status !== 'confirmed' ? (
        <button
          onClick={onConfirm}
          className="inline-flex items-center gap-1 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-800"
        >
          <CheckIcon size={13} strokeWidth={2.5} /> Confirm
        </button>
      ) : (
        <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white">
          <CheckIcon size={13} strokeWidth={3} /> Confirmed
        </span>
      )}
    </div>
  );
}

const inputCls =
  'w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-neutral-500">{label}</span>
      {children}
    </label>
  );
}

const numOrNull = (v: string) => (v.trim() === '' || isNaN(Number(v)) ? null : Number(v));

// ---------------------------------------------------------------- medicine

export function MedicineCardView({
  card,
  active,
  onHover,
  onConfirm,
  onSave,
  onPick,
}: CommonProps & { card: MedicineCard; onSave(patch: Partial<MedicineCard>): void; onPick(index: number): void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(card);
  useEffect(() => {
    if (!editing) setDraft(card);
  }, [card, editing]);

  if (editing) {
    const toggleTiming = (t: Timing) =>
      setDraft((d) => ({
        ...d,
        timing: d.timing.includes(t) ? d.timing.filter((x) => x !== t) : TIMINGS.map((x) => x.key).filter((k) => k === t || d.timing.includes(k)),
      }));
    return (
      <Shell status={card.status} active={active} onHover={onHover}>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <Field label="Medicine">
              <input className={inputCls} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Field>
          </div>
          <Field label="Strength (mg)">
            <input
              className={inputCls}
              inputMode="decimal"
              value={draft.strengthMg ?? ''}
              onChange={(e) => setDraft({ ...draft, strengthMg: numOrNull(e.target.value) })}
            />
          </Field>
          <Field label="Tablets per time">
            <input
              className={inputCls}
              inputMode="decimal"
              value={draft.dose}
              onChange={(e) => setDraft({ ...draft, dose: numOrNull(e.target.value) ?? 1 })}
            />
          </Field>
          <div className="col-span-2">
            <Field label="When">
              <div className="flex gap-2">
                {TIMINGS.map(({ key, label, Icon }) => (
                  <button
                    type="button"
                    key={key}
                    onClick={() => toggleTiming(key)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                      draft.timing.includes(key)
                        ? 'border-teal-500 bg-teal-50 text-teal-800'
                        : 'border-neutral-200 bg-white text-neutral-500'
                    }`}
                  >
                    <Icon size={14} /> {label}
                  </button>
                ))}
              </div>
            </Field>
          </div>
          <Field label="Food">
            <select className={inputCls} value={draft.food} onChange={(e) => setDraft({ ...draft, food: e.target.value as Food })}>
              <option value="before">Before food</option>
              <option value="after">After food</option>
              <option value="any">Any</option>
            </select>
          </Field>
          <Field label="Duration (days)">
            <input
              className={inputCls}
              inputMode="numeric"
              value={draft.durationDays ?? ''}
              onChange={(e) => setDraft({ ...draft, durationDays: numOrNull(e.target.value) })}
            />
          </Field>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={() => setEditing(false)} className="rounded-lg px-3 py-1.5 text-xs font-medium text-neutral-500 hover:bg-neutral-100">
            Cancel
          </button>
          <button
            onClick={() => {
              const { name, strengthMg, dose, timing, food, durationDays } = draft;
              onSave({ name: name.trim() || card.name, strengthMg, dose, timing, food, durationDays });
              setEditing(false);
            }}
            className="rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-neutral-700"
          >
            Save
          </button>
        </div>
      </Shell>
    );
  }

  const showCandidates = card.status === 'amber' && card.candidates.length > 0;
  return (
    <Shell status={card.status} active={active} onHover={onHover}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div
            className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg ${
              card.status === 'confirmed' ? 'bg-emerald-100 text-emerald-700' : 'bg-teal-50 text-teal-700'
            }`}
          >
            <PillIcon size={18} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <h3 className="truncate text-[17px] font-semibold tracking-tight text-neutral-900">{card.name || 'Unknown medicine'}</h3>
              <span className="text-sm font-medium text-neutral-500">{card.strengthMg != null ? `${card.strengthMg} mg` : 'strength ?'}</span>
            </div>
            <div className="mt-0.5 text-xs text-neutral-500">
              {card.dose} tablet{card.dose === 1 ? '' : 's'} each time
              {card.durationDays != null ? ` · ${card.durationDays} days` : ' · duration ?'}
            </div>
          </div>
        </div>
        <StatusBadge status={card.status} />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {TIMINGS.map(({ key, label, Icon }) => {
          const on = card.timing.includes(key);
          return (
            <span
              key={key}
              title={label}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${
                on ? 'bg-teal-600 text-white' : 'bg-neutral-100 text-neutral-400'
              }`}
            >
              <Icon size={13} /> {label}
            </span>
          );
        })}
        <span className="mx-1 h-4 w-px bg-neutral-200" />
        <span className="inline-flex items-center gap-1 rounded-md bg-neutral-100 px-2 py-1 text-xs font-medium text-neutral-700">
          <PlateIcon size={13} /> {FOOD_LABEL[card.food]}
        </span>
      </div>

      <Issues status={card.status} issues={card.issues} />

      {showCandidates && (
        <div className="mt-3">
          <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-amber-800">Did you mean? Say "first" or "second"</div>
          <div className="flex flex-wrap gap-2">
            {card.candidates.slice(0, 2).map((c, i) => (
              <button
                key={c + i}
                onClick={() => onPick(i)}
                className="inline-flex items-center gap-2 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-800 hover:bg-amber-50"
              >
                <span className="rounded bg-amber-100 px-1.5 py-px text-[10px] font-bold uppercase text-amber-800">{i === 0 ? 'first' : 'second'}</span>
                {c}
              </button>
            ))}
          </div>
        </div>
      )}

      <Actions status={card.status} onConfirm={onConfirm} onEdit={() => setEditing(true)} />
    </Shell>
  );
}

// ---------------------------------------------------------------- follow-up

export function FollowUpCardView({
  card,
  active,
  onHover,
  onConfirm,
  onSave,
}: CommonProps & { card: FollowUpCard; onSave(patch: Partial<FollowUpCard>): void }) {
  const [editing, setEditing] = useState(false);
  const [tests, setTests] = useState(card.tests.join(', '));
  const [days, setDays] = useState(card.followUpInDays?.toString() ?? '');
  useEffect(() => {
    if (!editing) {
      setTests(card.tests.join(', '));
      setDays(card.followUpInDays?.toString() ?? '');
    }
  }, [card, editing]);

  return (
    <Shell status={card.status} active={active} onHover={onHover}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg ${
              card.status === 'confirmed' ? 'bg-emerald-100 text-emerald-700' : 'bg-sky-50 text-sky-700'
            }`}
          >
            <FlaskIcon size={18} />
          </div>
          <div>
            <h3 className="text-[17px] font-semibold tracking-tight text-neutral-900">Tests &amp; follow-up</h3>
            <div className="mt-0.5 text-xs text-neutral-500">What happens before the next visit</div>
          </div>
        </div>
        <StatusBadge status={card.status} />
      </div>

      {editing ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Field label="Tests (comma separated)">
              <input className={inputCls} value={tests} onChange={(e) => setTests(e.target.value)} />
            </Field>
            <Field label="Review in (days)">
              <input className={inputCls} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
            </Field>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <button onClick={() => setEditing(false)} className="rounded-lg px-3 py-1.5 text-xs font-medium text-neutral-500 hover:bg-neutral-100">
              Cancel
            </button>
            <button
              onClick={() => {
                onSave({
                  tests: tests
                    .split(',')
                    .map((t) => t.trim())
                    .filter(Boolean),
                  followUpInDays: numOrNull(days),
                });
                setEditing(false);
              }}
              className="rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-neutral-700"
            >
              Save
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {card.tests.length ? (
              card.tests.map((t) => (
                <span key={t} className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-2 py-1 text-xs font-medium text-sky-800">
                  <FlaskIcon size={12} /> {t}
                </span>
              ))
            ) : (
              <span className="text-xs text-neutral-400">No tests</span>
            )}
            <span className="mx-1 h-4 w-px bg-neutral-200" />
            <span className="inline-flex items-center gap-1 rounded-md bg-neutral-100 px-2 py-1 text-xs font-medium text-neutral-700">
              <CalendarIcon size={12} />
              {card.followUpInDays != null ? `Review in ${fmtDays(card.followUpInDays)}` : 'Review date ?'}
            </span>
          </div>
          <Issues status={card.status} issues={card.issues} />
          <Actions status={card.status} onConfirm={onConfirm} onEdit={() => setEditing(true)} />
        </>
      )}
    </Shell>
  );
}

function fmtDays(d: number) {
  if (d % 7 === 0 && d >= 7) return `${d / 7} week${d === 7 ? '' : 's'}`;
  if (d === 30) return '1 month';
  return `${d} day${d === 1 ? '' : 's'}`;
}

