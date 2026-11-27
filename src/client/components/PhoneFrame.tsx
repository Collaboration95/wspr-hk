import type { ReactNode } from 'react';

/** iPhone-style device frame. Children fill the screen (390×780 logical). */
export function PhoneFrame({ children }: { children: ReactNode }) {
  return (
    <div className="relative h-[780px] w-[380px] rounded-[54px] bg-neutral-900 p-[12px] shadow-2xl ring-1 ring-black/10">
      <div className="relative h-full w-full overflow-hidden rounded-[42px] bg-white">
        <div className="pointer-events-none absolute left-1/2 top-2 z-30 h-[30px] w-[110px] -translate-x-1/2 rounded-full bg-black" />
        {children}
      </div>
    </div>
  );
}
