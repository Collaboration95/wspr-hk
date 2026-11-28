// D2 · Listening (variant A): tagged streaming transcript above the Flow-style bottom sheet.
// D2b · Processing: bars flatten to dots, ✓ becomes a spinner, the mascot thinks.
import { useEffect, useRef, useState } from 'react';
import { Mascot } from '../components/Mascot';
import { LiveWaveform } from '../components/Waveform';
import { fmtDur } from '../components/audio';
import { patientFor } from '../components/demoData';
import { getLevel } from '../components/levelBus';
import { useStore } from '../store';
import { langLabel, VisitHeader } from './parts';
import { tagWords } from './tagger';
import { discardVisit, endVisit, retryParse } from './visitFlow';

function useElapsed(running: boolean) {
  const [t, setT] = useState(0);
  const t0 = useRef(performance.now());
  useEffect(() => {
    if (!running) return;
    t0.current = performance.now() - t * 1000;
    const id = setInterval(() => setT((performance.now() - t0.current) / 1000), 250);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);
  return t;
}

export function ListeningScreen() {
  const lang = useStore((s) => s.lang);
  const phase = useStore((s) => s.phase);
  const words = useStore((s) => s.words);
  const err = useStore((s) => s.doctorError);
  const failed = useStore((s) => s.parseFailed);
  const patient = patientFor(lang);
  const thinking = phase === 'parsing';
  const elapsed = useElapsed(!thinking);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' });
  }, [words.length]);

  const segs = tagWords(words);
  // The last couple of words are still settling.
  let fromEnd = 0;
  const settling = new Set<number>();
  if (!thinking)
    for (let i = segs.length - 1; i >= 0 && fromEnd < 2; i--) {
      if (segs[i].tag) break;
      settling.add(i);
      fromEnd++;
    }

  return (
    <>
      <VisitHeader
        patient={patient}
        sub={`${patient.conditions} · ${patient.langLabel}`}
        onBack={discardVisit}
        right={<span className="mono text-[12px] text-terracotta">● {fmtDur(elapsed)}</span>}
      />
      <div className="relative flex min-h-0 flex-1 flex-col gap-2.5 px-3.5 pb-3.5 pt-1.5">
        <div ref={scroller} data-testid="doctor-transcript" className="no-scrollbar min-h-0 flex-1 overflow-y-auto text-[14.5px] leading-[1.95]">
          {segs.map((s, i) => (
            <span key={i}>
              {s.tag ? (
                <span className="tag">
                  {s.text}
                  <small>{s.tag}</small>
                </span>
              ) : s.strike ? (
                <s className="text-muted">{s.text}</s>
              ) : (
                <span style={settling.has(i) ? { opacity: 0.45 } : undefined}>{s.text}</span>
              )}{' '}
            </span>
          ))}
          {!thinking && <span className="anim-pulse inline-block h-[14px] w-[2px] translate-y-[2px] bg-voice-ink" />}
          {err && <div className="mt-2 text-[12px] text-terracotta">{err}</div>}
        </div>
        <div
          data-testid="doctor-listening-sheet"
          className="anim-sheet -mx-3.5 -mb-3.5 flex flex-col items-center gap-2 bg-sheet px-4 pb-[18px] pt-3.5"
          style={{ borderRadius: '28px 28px 34px 34px', boxShadow: '0 -8px 24px -14px rgba(33,26,22,.35)' }}
        >
          <div className="flex w-full items-center">
            <button className="circ l" onClick={discardVisit} aria-label="Discard">
              ✕
            </button>
            <span className="flex-1" />
            {failed ? (
              <button data-testid="parse-retry" className="pill dark" style={{ padding: '9px 16px' }} onClick={retryParse}>
                ↻ Try again
              </button>
            ) : (
              <button className="circ d" onClick={endVisit} disabled={thinking} aria-label="Done">
                {thinking ? <span className="anim-spin block h-4 w-4 rounded-full border-2 border-cream border-t-transparent" /> : '✓'}
              </button>
            )}
          </div>
          <Mascot state={failed ? 'idle' : thinking ? 'thinking' : 'listening'} size={54} />
          <LiveWaveform bars={26} level={getLevel('doctor')} active={!thinking} />
          <div data-testid="listening-status" className={`text-[13px] font-semibold ${failed ? 'text-terracotta' : ''}`}>
            {failed ? 'Couldn’t read that · try again' : thinking ? 'Thinking' : 'Listening'}
          </div>
          <div className="flex w-full items-center text-[12px] text-muted">
            <span className="text-[16px]">🌐</span>&nbsp;{langLabel(lang)}
          </div>
        </div>
      </div>
    </>
  );
}
