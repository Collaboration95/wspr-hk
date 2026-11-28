// Script cards beside each phone: the line to read aloud into your own mic, in the chosen language mix.
// The doctor card holds the page's only language switcher; it drives the STT language, the patient
// persona, the clips and the patient-side strings. "▶ Play the clip" is the fallback for demoers
// without a mic: it feeds that language's recorded clip through the virtual mic.
import { useEffect, useState } from 'react';
import { DEMO_SCRIPTS } from '../../shared/demoScripts';
import { endVisit, startVisit, cancelFix, discardVisit } from '../doctor/visitFlow';
import { ask, cancelRecording, reply, stopRecording } from '../patient/patientFlow';
import { useStore } from '../store';
import { stopAll } from './audio';
import { SCRIPT_LANGS, scriptFor, scriptLang } from './demoData';

export function stopEverything() {
  stopAll();
  cancelRecording();
  cancelFix();
  if (useStore.getState().phase === 'listening') discardVisit();
}

function LangSwitcher() {
  const lang = useStore((s) => scriptLang(s.lang));
  const setLang = useStore((s) => s.setLang);
  return (
    <div className="flex rounded-full bg-sheet p-[3px]" role="radiogroup" aria-label="Language">
      {SCRIPT_LANGS.map((l) => {
        const on = l === lang;
        const [native, rest] = DEMO_SCRIPTS[l].label.split(' + ');
        return (
          <button
            key={l}
            data-testid={`lang-${l}`}
            role="radio"
            aria-checked={on}
            lang={l}
            onClick={() => {
              if (on) return;
              stopEverything();
              setLang(l);
            }}
            className={`flex flex-1 flex-col items-center rounded-full px-2 py-1 leading-tight transition ${
              on ? 'bg-paper text-ink shadow-[0_1px_2px_rgba(0,0,0,.08)]' : 'text-muted hover:text-ink'
            }`}
          >
            <span className="text-[13px] font-semibold">{native}</span>
            <span className="text-[9.5px]">+ {rest}</span>
          </button>
        );
      })}
    </div>
  );
}

function PlayLink({ playing, disabled, onPlay, onStop, testId }: { playing: boolean; disabled: boolean; onPlay(): void; onStop(): void; testId: string }) {
  const ready = useStore((s) => s.config.ready);
  return (
    <button
      data-testid={testId}
      disabled={!ready || (disabled && !playing)}
      onClick={playing ? onStop : onPlay}
      className={`self-start text-[12px] font-semibold underline decoration-1 underline-offset-[3px] transition disabled:no-underline disabled:opacity-35 ${
        playing ? 'text-voice-ink' : 'text-muted hover:text-ink'
      }`}
    >
      {playing ? '■ Stop the clip' : ready ? '▶ Play the clip' : '▶ Play the clip · key not set'}
    </button>
  );
}

function Card({ testId, live, dim, children }: { testId: string; live: boolean; dim?: boolean; children: React.ReactNode }) {
  return (
    <aside
      data-testid={testId}
      className="flex w-[248px] flex-col gap-3 rounded-[20px] border-1.5 bg-paper p-4 transition"
      style={{ borderColor: live ? 'var(--voice-ink)' : 'var(--line)', opacity: dim ? 0.55 : 1 }}
    >
      {children}
    </aside>
  );
}

function Line({ lang, text, done }: { lang: string; text: string; done?: boolean }) {
  return (
    <p lang={lang} data-testid="script-line" className={`m-0 text-[18px] font-medium leading-[1.6] ${done ? 'text-muted' : ''}`}>
      {text}
    </p>
  );
}

export function DoctorScript() {
  const lang = useStore((s) => s.lang);
  const phase = useStore((s) => s.phase);
  const source = useStore((s) => s.source);
  const sent = useStore((s) => !!s.sentPlan);
  const sc = scriptFor(lang);
  const listening = phase === 'listening';
  return (
    <Card testId="script-doctor" live={listening}>
      <LangSwitcher />
      <div className="label !text-[10px]">Doctor</div>
      <Line lang={sc.lang} text={sc.doctor} done={sent} />
      <PlayLink
        testId="speaker-doctor-play"
        playing={listening && source === 'clip'}
        disabled={phase !== 'idle' || sent}
        onPlay={() => void startVisit('clip')}
        onStop={endVisit}
      />
    </Card>
  );
}

type Step = 'question' | 'reply';

export function PatientScript() {
  const lang = useStore((s) => s.lang);
  const rec = useStore((s) => s.patientRec);
  const sent = useStore((s) => !!s.sentPlan);
  const asked = useStore((s) => s.messages.some((m) => m.kind === 'answer'));
  const checkIn = useStore((s) => s.doses.some((d) => d.status === 'asked'));
  const sc = scriptFor(lang);
  const auto: Step = checkIn || asked ? 'reply' : 'question';
  const [step, setStep] = useState<Step>(auto);
  useEffect(() => setStep(auto), [auto]);

  const playing = rec?.source === 'clip' && rec.kind === step;
  return (
    <Card testId="script-patient" live={!!rec} dim={!sent}>
      <div className="flex items-center gap-1.5">
        <div className="label !text-[10px] flex-1">Patient</div>
        {(['question', 'reply'] as const).map((s) => (
          <button
            key={s}
            data-testid={`script-step-${s}`}
            onClick={() => setStep(s)}
            className={`rounded-full px-2.5 py-[3px] text-[11px] font-semibold transition ${step === s ? 'bg-ink text-cream' : 'text-muted hover:text-ink'}`}
          >
            {s === 'question' ? 'Ask' : 'Reply'}
          </button>
        ))}
      </div>
      <Line lang={sc.lang} text={step === 'question' ? sc.question : sc.reply} />
      <PlayLink
        testId={step === 'question' ? 'speaker-patient-question' : 'speaker-patient-reply'}
        playing={playing}
        disabled={!sent || !!rec}
        onPlay={() => void (step === 'question' ? ask('clip') : reply('clip'))}
        onStop={stopRecording}
      />
    </Card>
  );
}
