import { useEffect } from 'react';
import { useStore } from './store';
import { Frame } from './components/Frame';
import { PhoneFrame } from './components/PhoneFrame';
import { ProviderChips } from './components/ProviderChips';
import { DoctorPanel } from './doctor/DoctorPanel';
import { PatientPhone } from './patient/PatientPhone';
import { ClockControls } from './patient/ClockControls';
import type { ProviderConfig } from '../shared/types';

export default function App() {
  const setConfig = useStore((s) => s.setConfig);
  const reset = useStore((s) => s.reset);

  useEffect(() => {
    fetch('/api/config')
      .then((r) => (r.ok ? (r.json() as Promise<ProviderConfig>) : null))
      .then((c) => c && setConfig(c))
      .catch(() => {});
  }, [setConfig]);

  return (
    <div className="min-h-full">
      <header className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-4 px-8 pt-8">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            Sollu <span className="font-normal text-neutral-400">· சொல்லு</span>
          </h1>
          <p className="text-sm text-neutral-600">The doctor says the plan once. The patient hears it at home in the same words and asks back by voice.</p>
        </div>
        <div className="flex items-center gap-3">
          <ProviderChips />
          <button onClick={reset} className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm hover:bg-neutral-50">
            Reset demo
          </button>
        </div>
      </header>

      <main className="mx-auto flex max-w-[1400px] flex-col items-center gap-12 px-8 py-10 lg:flex-row lg:items-start lg:justify-center">
        <Frame label="Patient" sub="Lakshmi, 68 · her phone at home">
          <PhoneFrame>
            <PatientPhone />
          </PhoneFrame>
          <ClockControls />
        </Frame>
        <Frame label="Doctor" sub="Dr. Priya Raman · clinic laptop" className="w-full max-w-[900px] flex-1">
          <div className="min-h-[780px] w-full overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-xl">
            <DoctorPanel />
          </div>
        </Frame>
      </main>
    </div>
  );
}
