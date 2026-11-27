// The patient's phone: a green messaging-style chat with Dr. Priya Raman via Sollu.
// Renders INSIDE PhoneFrame's 356×756 screen (dynamic island at the top).
import { useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '../../shared/types';
import { DOCTOR, useStore } from '../store';
import { AskBar } from './AskBar';
import { MessageView } from './Bubbles';
import { CallOverlay } from './CallOverlay';
import { dayLabel, fmtTime, usePatientUi } from './session';
import { Alert, ChevronLeft, Mic, Phone, Stethoscope, Wifi } from './icons';
import { say } from './voice';

const FONT = "Inter, 'Noto Sans Tamil', system-ui, sans-serif";

function StatusBar() {
  const clock = useStore((s) => s.clock);
  const t = fmtTime(clock).replace(/ (AM|PM)$/, '');
  return (
    <div className="flex h-[46px] items-center justify-between bg-[#0b5a43] px-7 pt-1 text-white">
      <span className="w-[70px] text-[16px] font-semibold tabular-nums">{t}</span>
      <span className="flex w-[70px] items-center justify-end gap-1.5">
        <span className="flex items-end gap-[2px]" aria-hidden>
          {[5, 7, 9, 11].map((h) => (
            <span key={h} className="w-[3px] rounded-sm bg-white" style={{ height: h }} />
          ))}
        </span>
        <Wifi size={15} />
        <span className="relative ml-0.5 h-[11px] w-[22px] rounded-[3px] border border-white/80 p-[1.5px]" aria-hidden>
          <span className="block h-full w-[75%] rounded-[1px] bg-white" />
          <span className="absolute -right-[3px] top-[3px] h-[4px] w-[2px] rounded-r bg-white/80" />
        </span>
      </span>
    </div>
  );
}

function Header({ busy }: { busy: string | null }) {
  return (
    <div className="flex items-center gap-2 bg-[#0b5a43] px-2 pb-2.5 pt-1 text-white shadow-md">
      <ChevronLeft size={24} className="opacity-90" />
      <div className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full bg-gradient-to-br from-emerald-300 to-emerald-600 text-[16px] font-bold">
        PR
        <span className="absolute -bottom-0.5 -right-0.5 grid h-[18px] w-[18px] place-items-center rounded-full bg-white text-[#0b5a43]">
          <Stethoscope size={11} />
        </span>
      </div>
      <div className="min-w-0 flex-1 leading-tight">
        <div className="truncate text-[17px] font-semibold">{DOCTOR.name} · Sollu</div>
        <div className="truncate text-[13px] text-emerald-100/90">{busy ?? 'Raman Family Clinic · online'}</div>
      </div>
      <a href={`tel:${DOCTOR.phone.replace(/[^\d+]/g, '')}`} aria-label="Call clinic" className="grid h-10 w-10 place-items-center rounded-full hover:bg-white/10">
        <Phone size={20} />
      </a>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
      <div className="relative mb-6 grid h-28 w-28 place-items-center">
        <span className="absolute inset-0 animate-ping rounded-full bg-emerald-400/15" style={{ animationDuration: '2.4s' }} />
        <div className="relative grid h-24 w-24 place-items-center rounded-full bg-white text-[#0b6e4f] shadow-lg">
          <Mic size={40} />
        </div>
      </div>
      <div className="text-[21px] font-bold leading-snug text-neutral-800">Doctor message-kaaga kaathirukkom</div>
      <div className="mt-1 text-[16px] leading-snug text-neutral-600">மருத்துவர் செய்திக்காகக் காத்திருக்கிறோம்</div>
      <div className="mt-3 text-[14px] text-neutral-500">Waiting for your doctor’s voice message</div>
      <div className="mt-5 flex gap-1.5" aria-hidden>
        {[0, 1, 2].map((i) => (
          <span key={i} className="h-2.5 w-2.5 animate-bounce rounded-full bg-[#1faa59]" style={{ animationDelay: `${i * 0.15}s` }} />
        ))}
      </div>
    </div>
  );
}

function EmergencyBanner() {
  const on = usePatientUi((s) => s.emergency);
  const set = usePatientUi((s) => s.setEmergency);
  if (!on) return null;
  return (
    <div className="z-10 flex items-center gap-2 bg-red-600 px-3 py-2.5 text-white shadow-lg">
      <Alert size={22} className="shrink-0" />
      <div className="min-w-0 flex-1 text-[15px] font-bold leading-tight">Udane hospital-ku ponga</div>
      <a href="tel:108" className="flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-[18px] font-extrabold text-red-600">
        <Phone size={16} /> 108
      </a>
      <button onClick={() => set(false)} aria-label="Close" className="px-1 text-[20px] leading-none text-white/80">
        ×
      </button>
    </div>
  );
}

/** Lock-screen style drop-down when the doctor's message arrives. */
function ArrivalToast({ show }: { show: boolean }) {
  return (
    <div
      className={`pointer-events-none absolute inset-x-2 top-[50px] z-30 rounded-2xl bg-white/95 px-3 py-2.5 shadow-xl ring-1 ring-black/5 backdrop-blur transition-all duration-500 ${
        show ? 'translate-y-0 opacity-100' : '-translate-y-6 opacity-0'
      }`}
    >
      <div className="flex items-center gap-2.5">
        <div className="grid h-9 w-9 place-items-center rounded-xl bg-[#1faa59] text-white">
          <Mic size={18} />
        </div>
        <div className="min-w-0 leading-tight">
          <div className="text-[14px] font-semibold text-neutral-900">{DOCTOR.name}</div>
          <div className="truncate text-[14px] text-neutral-600">🎤 Voice message · ungal maathirai vivaram</div>
        </div>
      </div>
    </div>
  );
}

function DaySep({ at }: { at: number }) {
  return (
    <div className="flex justify-center py-1">
      <span className="rounded-lg bg-white/85 px-3 py-1 text-[12px] font-semibold uppercase tracking-wide text-neutral-600 shadow-sm">{dayLabel(at)}</span>
    </div>
  );
}

function supersededSet(messages: ChatMessage[]): Set<string> {
  const out = new Set<string>();
  const seen = new Set<string>();
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.kind !== 'reminder' || !m.doseId) continue;
    if (seen.has(m.doseId)) out.add(m.id);
    seen.add(m.doseId);
  }
  return out;
}

export function PatientPhone() {
  const messages = useStore((s) => s.messages);
  const speaking = usePatientUi((s) => s.speakingId !== null || s.playingId !== null);
  const inCall = usePatientUi((s) => s.calls.length > 0);
  const scroller = useRef<HTMLDivElement>(null);
  const [toast, setToast] = useState(false);
  const sent = messages.some((m) => m.kind === 'plan');

  // Doctor's message arrives: drop-down toast + Sollu announces it.
  useEffect(() => {
    if (!sent) return;
    setToast(true);
    const t1 = setTimeout(() => setToast(false), 3800);
    const t2 = setTimeout(() => void say('Dr. Priya kitta irundhu voice message vandhirukku. Play button-a thottu kelunga.'), 900);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [sent]);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages.length]);

  const sup = supersededSet(messages);

  return (
    <div className="relative flex h-full flex-col bg-[#efeae2] text-neutral-900 antialiased" style={{ fontFamily: FONT }}>
      <StatusBar />
      <Header busy={inCall ? 'Sollu voice check-in…' : speaking ? 'Sollu pesudhu…' : null} />
      <EmergencyBanner />

      {messages.length === 0 ? (
        <EmptyState />
      ) : (
        <div
          ref={scroller}
          className="flex-1 space-y-2 overflow-y-auto overflow-x-hidden px-2.5 py-3"
          style={{
            backgroundImage: 'radial-gradient(rgba(11,90,67,0.07) 1px, transparent 1.2px)',
            backgroundSize: '16px 16px',
          }}
        >
          <div className="mx-auto mb-1 w-fit max-w-[280px] rounded-lg bg-amber-50 px-3 py-1.5 text-center text-[12px] leading-snug text-amber-900 shadow-sm">
            🔒 Doctor sonna maathiriye. Sollu doctor sonnadhai mattum dhaan sollum.
          </div>
          {messages.map((m, i) => (
            <div key={m.id}>
              {(i === 0 || Math.floor(messages[i - 1].at / 1440) !== Math.floor(m.at / 1440)) && <DaySep at={m.at} />}
              <MessageView m={m} superseded={sup.has(m.id)} />
            </div>
          ))}
          <div className="h-1" />
        </div>
      )}

      <AskBar enabled={sent && !inCall} />
      <ArrivalToast show={toast} />
      <CallOverlay />
    </div>
  );
}
