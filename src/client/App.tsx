import { useEffect, useState, type ReactNode } from 'react';
import type { DemoLang, ProviderConfig } from '../shared/types';
import { Mascot } from './components/Mascot';
import { DoctorSpeaker, PatientSpeaker } from './components/SpeakerBox';
import { stopAll } from './components/audio';
import { DoctorPhone } from './doctor/DoctorPhone';
import { cancelFix, discardVisit } from './doctor/visitFlow';
import { ClockControls } from './patient/ClockControls';
import { PatientPhone } from './patient/PatientPhone';
import { cancelRecording } from './patient/patientFlow';
import { useStore } from './store';

const LANGS: { id: DemoLang; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'ta', label: 'தமிழ் + English' },
  { id: 'kn', label: 'ಕನ್ನಡ + English' },
];

function stopEverything() {
  stopAll();
  cancelRecording();
  cancelFix();
  if (useStore.getState().phase === 'listening') discardVisit();
}

function Header() {
  const lang = useStore((s) => s.lang);
  const setLang = useStore((s) => s.setLang);
  const reset = useStore((s) => s.reset);
  return (
    <header className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center gap-x-6 gap-y-3 px-6 pt-5">
      <div className="flex items-center gap-2">
        <Mascot state="idle" size={40} />
        <span className="font-serif text-[32px] font-medium leading-none tracking-[-0.01em]">Sollu</span>
      </div>
      <span className="flex-1" />
      <div className="flex rounded-full bg-sheet p-[3px]" role="radiogroup" aria-label="Language">
        {LANGS.map((l) => (
          <button
            key={l.id}
            role="radio"
            aria-checked={lang === l.id}
            onClick={() => {
              if (l.id !== lang) stopEverything();
              setLang(l.id);
            }}
            className={`rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
              lang === l.id ? 'bg-paper text-ink shadow-[0_1px_2px_rgba(0,0,0,.08)]' : 'text-muted hover:text-ink'
            }`}
          >
            {l.label}
          </button>
        ))}
      </div>
      <button
        className="rounded-full border-1.5 border-ink bg-paper px-4 py-1.5 text-[12.5px] font-bold hover:bg-cream"
        onClick={() => {
          stopEverything();
          reset();
        }}
      >
        ↺ Reset
      </button>
    </header>
  );
}

/** Scale the 300 × 630 design-size phones to the window height. */
function usePhoneZoom() {
  const calc = () =>
    Math.max(0.75, Math.min(1.3, (window.innerHeight - 190) / 630, window.innerWidth >= 1100 ? (window.innerWidth - 2 * 200 - 4 * 24 - 48) / 600 : 2));
  const [z, setZ] = useState(calc);
  useEffect(() => {
    const on = () => setZ(calc());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return z;
}

function Column({ label, zoom, children, below }: { label: string; zoom: number; children: ReactNode; below?: ReactNode }) {
  return (
    <section className="flex flex-col items-center gap-3">
      <div className="label">{label}</div>
      <div style={{ zoom }}>{children}</div>
      {below}
    </section>
  );
}

export default function App() {
  const setConfig = useStore((s) => s.setConfig);
  const zoom = usePhoneZoom();

  useEffect(() => {
    fetch('/api/config')
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? (r.json() as Promise<ProviderConfig>) : null))
      .then((c) => c && setConfig(c))
      .catch(() => {});
  }, [setConfig]);

  return (
    <div className="flex min-h-screen flex-col bg-board">
      <Header />
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-wrap items-start justify-center gap-x-6 gap-y-8 px-6 pb-8 pt-4">
        <div className="order-1 flex self-center pt-6 xl:pt-0">
          <PatientSpeaker />
        </div>
        <div className="order-2">
          <Column label="Patient" zoom={zoom} below={<div style={{ width: 300 * zoom }}><ClockControls /></div>}>
            <PatientPhone />
          </Column>
        </div>
        <div className="order-3">
          <Column label="Doctor" zoom={zoom}>
            <DoctorPhone />
          </Column>
        </div>
        <div className="order-4 flex self-center pt-6 xl:pt-0">
          <DoctorSpeaker />
        </div>
      </main>
    </div>
  );
}
