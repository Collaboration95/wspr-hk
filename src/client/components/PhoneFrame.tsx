// Phone shell at the design board's exact size (300 × 630, 9 px ink bezel, dynamic island).
// The page scales it with CSS zoom so every inner px matches docs/design/screens.html.
import type { ReactNode } from 'react';

function StatusIcons() {
  return (
    <span className="flex items-center gap-[5px]" aria-hidden>
      <svg width="16" height="10" viewBox="0 0 16 10">
        {[3, 5, 7.5, 10].map((h, i) => (
          <rect key={i} x={i * 4} y={10 - h} width="3" height={h} rx="0.8" fill="currentColor" />
        ))}
      </svg>
      <svg width="22" height="11" viewBox="0 0 22 11">
        <rect x="0.5" y="0.5" width="18.5" height="10" rx="3" fill="none" stroke="currentColor" opacity=".45" />
        <rect x="2" y="2" width="13" height="7" rx="1.6" fill="currentColor" />
        <rect x="20" y="3.5" width="1.6" height="4" rx="0.8" fill="currentColor" opacity=".45" />
      </svg>
    </span>
  );
}

export function PhoneFrame({
  time,
  statusBg,
  children,
  overlay,
  className = '',
}: {
  time: string;
  /** Background behind the status bar (paper on chat/visit screens, transparent on list screens). */
  statusBg?: string;
  children: ReactNode;
  overlay?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`relative flex h-[630px] w-[300px] flex-none flex-col overflow-hidden rounded-[48px] border-[9px] border-ink bg-cream ${className}`}
    >
      <div className="absolute left-1/2 top-2 z-30 h-6 w-[86px] -translate-x-1/2 rounded-[14px] bg-ink" />
      <div className="flex h-10 flex-none items-center justify-between px-[22px] pt-1.5 text-[12px] font-semibold" style={{ background: statusBg }}>
        <span className="mono tabular-nums" style={{ fontFamily: 'Figtree' }}>
          {time}
        </span>
        <StatusIcons />
      </div>
      {children}
      {overlay}
    </div>
  );
}
