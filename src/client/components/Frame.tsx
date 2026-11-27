import type { ReactNode } from 'react';

/** A labelled frame on the board, like a Figma frame with its name underneath. */
export function Frame({ label, sub, children, className = '' }: { label: string; sub?: string; children: ReactNode; className?: string }) {
  return (
    <figure className={`flex flex-col items-center gap-3 ${className}`}>
      {children}
      <figcaption className="text-center">
        <div className="text-sm font-semibold tracking-wide text-ink">{label}</div>
        {sub && <div className="text-xs text-neutral-500">{sub}</div>}
      </figcaption>
    </figure>
  );
}
