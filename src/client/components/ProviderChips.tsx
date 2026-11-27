import { useStore } from '../store';

function Chip({ label, value }: { label: string; value: string | null; }) {
  const on = !!value;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${on ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-neutral-200 bg-white text-neutral-600'}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-emerald-500' : 'bg-neutral-400'}`} />
      {label}: {value ?? 'browser / rules (key not set)'}
    </span>
  );
}

export function ProviderChips() {
  const c = useStore((s) => s.config);
  return (
    <div className="flex flex-wrap gap-2">
      <Chip label="Speech" value={c.stt} />
      <Chip label="Voice" value={c.tts} />
      <Chip label="AI" value={c.llm} />
    </div>
  );
}
