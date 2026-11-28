import { useEffect, useState, type ReactNode } from 'react';
import type { ProviderConfig } from '../shared/types';
import { Mascot } from './components/Mascot';
import { DoctorScript, PatientScript, stopEverything } from './components/ScriptCards';
import { DoctorPhone } from './doctor/DoctorPhone';
import { ClockControls } from './patient/ClockControls';
import { PatientPhone } from './patient/PatientPhone';
import { useStore } from './store';

function Header() {
  const reset = useStore((s) => s.reset);
  return (
    <header className="mx-auto flex w-full max-w-[1440px] items-center gap-6 px-6 pt-5">
      <div className="flex items-center gap-2">
        <Mascot state="idle" size={40} />
        <span className="font-serif text-[32px] font-medium leading-none tracking-[-0.01em]">Sollu</span>
      </div>
      <span className="flex-1" />
      <button
        data-testid="reset"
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

const KEY_LABEL: Record<string, string> = { ELEVENLABS_API_KEY: 'ElevenLabs', OPENAI_API_KEY: 'OpenAI' };

/** Both keys are required. Without them the app opens, shows both phones, and can't record. */
function KeysBanner() {
  const loaded = useStore((s) => s.configLoaded);
  const { ready, missing } = useStore((s) => s.config);
  if (!loaded || ready) return null;
  return (
    <div className="mx-auto w-full max-w-[1440px] px-6 pt-3">
      <div
        data-testid="keys-banner"
        role="status"
        className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[16px] border-1.5 border-marigold bg-marigold-soft px-4 py-2.5 text-[13px]"
      >
        <span className="font-bold">{missing.map((k) => `${KEY_LABEL[k] ?? k} key not set`).join(' · ')}</span>
        <span className="text-muted">
          Add them to <span className="mono text-ink">.env</span> (see <span className="mono text-ink">.env.example</span>) and restart.
        </span>
      </div>
    </div>
  );
}

const CARD_W = 248;

/** Scale the 300 × 630 design-size phones to the window height. */
function usePhoneZoom() {
  const calc = () =>
    Math.max(0.75, Math.min(1.3, (window.innerHeight - 190) / 630, window.innerWidth >= 1100 ? (window.innerWidth - 2 * CARD_W - 4 * 24 - 48) / 600 : 2));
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
      .then((c) => c && setConfig({ ...c, missing: Array.isArray(c.missing) ? c.missing : [] }))
      .catch(() => {});
  }, [setConfig]);

  return (
    <div className="flex min-h-screen flex-col bg-board">
      <Header />
      <KeysBanner />
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-wrap items-start justify-center gap-x-6 gap-y-8 px-6 pb-8 pt-4">
        <div className="order-1 flex self-center pt-6 xl:pt-0">
          <PatientScript />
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
          <DoctorScript />
        </div>
      </main>
    </div>
  );
}
