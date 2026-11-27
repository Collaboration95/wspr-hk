// Mic level meter. Uses the real level when stt reports one, else a gentle idle animation.
const CSS = `@keyframes sollu-bar{0%,100%{transform:scaleY(.35)}50%{transform:scaleY(1)}}`;

export function LevelBars({ level, className = '', bars = 7 }: { level: number | null; className?: string; bars?: number }) {
  return (
    <div className={`flex h-6 items-center gap-[3px] ${className}`} aria-hidden>
      <style>{CSS}</style>
      {Array.from({ length: bars }, (_, i) => {
        const shape = 0.45 + 0.55 * Math.sin(((i + 0.5) / bars) * Math.PI);
        const h = level === null ? 100 * shape : Math.max(15, Math.min(100, level * 140 * shape));
        return (
          <span
            key={i}
            className="w-[4px] origin-center rounded-full bg-current"
            style={
              level === null
                ? { height: `${h}%`, animation: `sollu-bar ${0.7 + (i % 3) * 0.18}s ease-in-out ${i * 0.08}s infinite` }
                : { height: `${h}%`, transition: 'height 80ms linear' }
            }
          />
        );
      })}
    </div>
  );
}
