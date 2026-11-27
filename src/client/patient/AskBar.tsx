// Bottom "Kelunga" bar: one big tap-to-talk button, live level + interim text, type-in fallback,
// suggestion chips after two unclear questions.
import { useRef, useState } from 'react';
import type { PatientAnswer, Plan } from '../../shared/types';
import { answerQuestion } from '../../shared/answers';
import { useStore } from '../store';
import { LevelBars } from './LevelBars';
import { stopNote } from './player';
import { usePatientUi } from './session';
import { Keyboard, Mic, Send } from './icons';
import { listenOnce, say, stopListeningNow, stopTalking } from './voice';

type Mode = 'idle' | 'listening' | 'thinking' | 'speaking';

function defaultSuggestions(plan: Plan | null): string[] {
  const meds = plan?.medicines.filter((m) => m.status === 'confirmed') ?? [];
  const night = meds.find((m) => m.timing.includes('night'));
  const morning = meds.find((m) => m.timing.includes('morning'));
  return [
    night ? 'Night tablet saapaattukku munnadiya, pinnadiya?' : 'Maathirai saapaattukku munnadiya, pinnadiya?',
    morning ? 'Kaalaiyila endha maathirai?' : 'Endha maathirai eppo saapdanum?',
    'Evlo naal saapdanum?',
  ];
}

export function AskBar({ enabled }: { enabled: boolean }) {
  const plan = useStore((s) => s.plan);
  const [mode, setMode] = useState<Mode>('idle');
  const [interim, setInterim] = useState('');
  const [level, setLevel] = useState<number | null>(null);
  const [hint, setHint] = useState('');
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState('');
  const [chips, setChips] = useState<string[] | null>(null);
  const misses = useRef(0);
  const unclear = useRef(0);
  const ctrl = useRef<AbortController | null>(null);

  async function ask(q: string, audioUrl?: string) {
    const st = useStore.getState();
    const ui = usePatientUi.getState();
    setHint('');
    setChips(null);
    st.addMessage({ from: 'patient', kind: audioUrl ? 'voice' : 'text', text: q, audioUrl });
    setMode('thinking');
    let ans: PatientAnswer;
    try {
      ans = st.plan ? answerQuestion(q, st.plan) : { kind: 'unclear', reply: 'Innum doctor message varala.' };
    } catch {
      ans = { kind: 'unclear', reply: 'Sariya kekkala, innoru thadava kelunga.' };
    }
    let reply = ans.reply;
    if (ans.kind === 'unclear') {
      unclear.current += 1;
      if (unclear.current >= 2) {
        setChips(ans.suggestions?.length ? ans.suggestions.slice(0, 3) : defaultSuggestions(st.plan));
        reply = `${ans.reply} Illa, keezha irukkura kelviyai thottu kelunga.`;
      }
    } else {
      unclear.current = 0;
    }
    const id = st.addMessage({ from: 'sollu', kind: 'text', text: reply });
    ui.setMeta(id, { answerKind: ans.kind });
    if (ans.kind === 'emergency') ui.setEmergency(true);
    setMode('speaking');
    await say(reply, id);
    setMode('idle');
  }

  async function onMic() {
    if (mode === 'listening') return stopListeningNow(ctrl.current);
    if (mode !== 'idle' && mode !== 'speaking') return;
    stopNote();
    stopTalking();
    setHint('');
    setInterim('');
    setLevel(null);
    const c = new AbortController();
    ctrl.current = c;
    setMode('listening');
    const r = await listenOnce({ signal: c.signal, maxMs: 10000, onInterim: setInterim, onLevel: setLevel });
    ctrl.current = null;
    setInterim('');
    if (!r.text) {
      misses.current += 1;
      const msg = misses.current >= 2 ? 'Kekkala. Keezha type pannalaam, illa thirumba mic-a thottu sollunga.' : 'Kekkudha? Mic-a thottu sollunga.';
      if (misses.current >= 2) setTyping(true);
      setHint(msg);
      setMode('speaking');
      await say(msg);
      setMode('idle');
      return;
    }
    misses.current = 0;
    await ask(r.text, r.audioBlob ? URL.createObjectURL(r.audioBlob) : undefined);
  }

  function submitDraft() {
    const q = draft.trim();
    if (!q || mode === 'listening' || mode === 'thinking') return;
    setDraft('');
    void ask(q);
  }

  const listening = mode === 'listening';

  return (
    <div className="relative z-10 border-t border-black/5 bg-[#f6f5f3] px-3 pb-6 pt-2">
      {/* live interim text / hint */}
      {(listening || hint) && (
        <div className={`mb-2 rounded-2xl px-3 py-2 text-[16px] leading-snug ${listening ? 'bg-[#d9fdd3] text-neutral-900' : 'bg-amber-50 text-amber-900'}`}>
          {listening ? interim || <span className="text-neutral-500">Kekkuren… pesunga</span> : hint}
        </div>
      )}

      {chips && !listening && (
        <div className="mb-2 flex flex-col gap-1.5">
          {chips.map((c) => (
            <button
              key={c}
              onClick={() => void ask(c)}
              className="rounded-2xl border border-emerald-200 bg-white px-3 py-2 text-left text-[16px] font-semibold text-[#0b6e4f] shadow-sm active:bg-emerald-50"
            >
              🔊 {c}
            </button>
          ))}
        </div>
      )}

      {typing && (
        <form
          className="mb-2 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submitDraft();
          }}
        >
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={!enabled}
            placeholder="Ungal kelvi…"
            className="min-w-0 flex-1 rounded-full border border-neutral-300 bg-white px-4 py-2.5 text-[16px] outline-none focus:border-emerald-500"
          />
          <button type="submit" disabled={!enabled || !draft.trim()} aria-label="Send question" className="grid h-11 w-11 place-items-center rounded-full bg-[#0b6e4f] text-white disabled:opacity-40">
            <Send size={20} />
          </button>
        </form>
      )}

      <div className="flex items-center gap-2">
        <button
          onClick={() => void onMic()}
          disabled={!enabled || mode === 'thinking'}
          aria-label={listening ? 'Stop and ask' : 'Tap to ask Sollu'}
          className={`relative flex h-[64px] flex-1 items-center justify-center gap-3 rounded-full text-[22px] font-bold text-white shadow-lg transition active:scale-[0.98] disabled:bg-neutral-300 disabled:shadow-none ${
            listening ? 'bg-red-500' : 'bg-[#1faa59]'
          }`}
        >
          {listening && <span className="absolute inset-0 animate-ping rounded-full bg-red-400/40" />}
          {listening ? (
            <>
              <LevelBars level={level} className="text-white" />
              <span>Mudinjadhu</span>
            </>
          ) : mode === 'thinking' ? (
            <span>Yosikkiren…</span>
          ) : (
            <>
              <Mic size={26} />
              <span>Kelunga 🎤</span>
            </>
          )}
        </button>
        <button
          onClick={() => setTyping((t) => !t)}
          disabled={!enabled}
          aria-label="Type a question"
          className={`grid h-[52px] w-[52px] shrink-0 place-items-center rounded-full ${typing ? 'bg-[#0b6e4f] text-white' : 'bg-white text-neutral-600 shadow'} disabled:opacity-40`}
        >
          <Keyboard size={22} />
        </button>
      </div>
      <div className="mt-1.5 text-center text-[12px] text-neutral-500">{enabled ? 'Thottu pesunga · tap once to talk' : 'Doctor message vandhadhum kekkalaam'}</div>
    </div>
  );
}
