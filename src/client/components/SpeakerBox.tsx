// Speaker boxes next to each phone. A judge presses one: the real clip plays out loud and the same
// audio goes into the app as a virtual mic, so the phone reacts exactly as if the person spoke.
import type { ReactNode } from 'react';
import { endVisit, startVisit } from '../doctor/visitFlow';
import { ask, reply, stopRecording } from '../patient/patientFlow';
import { useStore } from '../store';
import { Mascot } from './Mascot';
import { patientFor } from './demoData';

function Grille({ on }: { on: boolean }) {
  const dots: ReactNode[] = [];
  for (let r = 0; r < 4; r++) {
    const n = r === 0 ? 1 : r * 7;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + r * 0.4;
      dots.push(<circle key={`${r}-${i}`} cx={26 + Math.cos(a) * r * 6.2} cy={26 + Math.sin(a) * r * 6.2} r={1.9} fill="var(--ink)" />);
    }
  }
  return (
    <span className="relative inline-flex h-[60px] w-[60px] flex-none items-center justify-center rounded-full border-1.5 border-ink bg-cream">
      {on && (
        <>
          <span className="absolute inset-[-6px] animate-ping rounded-full border-2 border-voice-ink opacity-30" />
          <span className="absolute inset-[-2px] rounded-full border-2 border-voice-ink/40" />
        </>
      )}
      <svg width="52" height="52" viewBox="0 0 52 52" className={on ? 'anim-bob' : ''}>
        {dots}
      </svg>
    </span>
  );
}

function Box({ title, playing, children, mascot }: { title: string; playing: boolean; children: ReactNode; mascot: 'idle' | 'listening' | 'happy' }) {
  return (
    <div className="relative w-[200px] rounded-[24px] border-1.5 border-ink bg-paper p-3.5 pt-4" style={{ boxShadow: '0 3px 0 var(--ink)' }}>
      <span className="absolute -top-[18px] right-3">
        <Mascot state={mascot} size={40} />
      </span>
      <div className="mb-3 flex items-center gap-2.5">
        <Grille on={playing} />
        <div className="label !text-[9.5px] leading-[1.35]">{title}</div>
      </div>
      <div className="flex flex-col gap-1.5">{children}</div>
    </div>
  );
}

function PlayButton({ label, sub, playing, disabled, onPlay, onStop, testId }: { label: string; sub: string; playing: boolean; disabled?: boolean; onPlay(): void; onStop(): void; testId?: string }) {
  return (
    <button
      data-testid={testId}
      className={`flex w-full items-center gap-2 rounded-full border-1.5 px-3 py-2 text-left transition disabled:opacity-35 ${
        playing ? 'border-voice-ink bg-voice' : 'border-ink bg-ink text-cream hover:-translate-y-px'
      }`}
      disabled={disabled && !playing}
      onClick={playing ? onStop : onPlay}
    >
      <span className="text-[12px]">{playing ? '■' : '▶'}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-bold leading-tight">{playing ? 'Stop' : label}</span>
        <span className={`mono block truncate text-[9.5px] ${playing ? 'text-voice-ink' : 'opacity-60'}`}>{sub}</span>
      </span>
    </button>
  );
}

export function DoctorSpeaker() {
  const phase = useStore((s) => s.phase);
  const source = useStore((s) => s.source);
  const sent = useStore((s) => !!s.sentPlan);
  const lang = useStore((s) => s.lang);
  const playing = phase === 'listening' && source === 'clip';
  const kn = patientFor(lang).lang === 'kn';
  return (
    <Box title="Speaker · doctor" playing={playing} mascot={playing ? 'listening' : sent ? 'happy' : 'idle'}>
      <PlayButton
        testId="speaker-doctor-play"
        label="Play the doctor"
        sub={kn ? 'ಕನ್ನಡ + English · mock' : 'தமிழ் + English · 0:18'}
        playing={playing}
        disabled={phase !== 'idle' || sent}
        onPlay={() => void startVisit('clip')}
        onStop={endVisit}
      />
    </Box>
  );
}

export function PatientSpeaker() {
  const rec = useStore((s) => s.patientRec);
  const sent = useStore((s) => !!s.sentPlan);
  const lang = useStore((s) => s.lang);
  const kn = patientFor(lang).lang === 'kn';
  const playingQ = rec?.source === 'clip' && rec.kind === 'question';
  const playingR = rec?.source === 'clip' && rec.kind === 'reply';
  return (
    <Box title="Speaker · patient" playing={!!(playingQ || playingR)} mascot={rec ? 'listening' : 'idle'}>
      <PlayButton
        testId="speaker-patient-question"
        label="Play the patient"
        sub={kn ? 'before or after food?' : 'முன்னாடியா, அப்புறமா?'}
        playing={!!playingQ}
        disabled={!sent || !!rec}
        onPlay={() => void ask('clip')}
        onStop={stopRecording}
      />
      <PlayButton
        testId="speaker-patient-reply"
        label="Play the reply"
        sub={kn ? 'taken · dizzy' : 'taken · dizzy · 9 PM'}
        playing={!!playingR}
        disabled={!sent || !!rec}
        onPlay={() => void reply('clip')}
        onStop={stopRecording}
      />
    </Box>
  );
}
