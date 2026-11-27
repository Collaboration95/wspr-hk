// Text with tappable glossary terms: dotted underline, one tap speaks a one-line Tamil explanation.
import { useState } from 'react';
import { GLOSSARY, findTerms } from '../../shared/glossary';
import { say } from './voice';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function explain(term: string): string {
  const key = Object.keys(GLOSSARY).find((k) => k.toLowerCase() === term.toLowerCase());
  return key ? GLOSSARY[key] : '';
}

export function GlossText({ text, className = '' }: { text: string; className?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  let terms: string[] = [];
  try {
    terms = findTerms(text);
  } catch {
    terms = [];
  }
  if (!terms.length) return <span className={className}>{text}</span>;

  // Longest first so "BP tablet" wins over "tablet".
  const re = new RegExp(`(${[...terms].sort((a, b) => b.length - a.length).map(esc).join('|')})`, 'gi');
  const parts = text.split(re);

  return (
    <span className={className}>
      {parts.map((part, i) => {
        const line = i % 2 === 1 ? explain(part) : '';
        if (!line) return <span key={i}>{part}</span>;
        const k = `${i}:${part}`;
        return (
          <span key={i} className="relative inline">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(k);
                void say(line).then(() => setOpen((o) => (o === k ? null : o)));
              }}
              className="rounded-sm font-semibold text-[#0b6e4f] underline decoration-[#0b6e4f]/70 decoration-dotted decoration-2 underline-offset-4 hover:bg-emerald-100/70"
              title={line}
            >
              {part}
            </button>
            {open === k && (
              <span className="absolute bottom-full left-0 z-20 mb-1.5 block w-56 rounded-xl bg-neutral-900 px-3 py-2 text-[14px] font-normal leading-snug text-white shadow-lg">
                <span className="mb-0.5 block text-[11px] font-semibold uppercase tracking-wide text-emerald-300">🔊 {part}</span>
                {line}
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}
