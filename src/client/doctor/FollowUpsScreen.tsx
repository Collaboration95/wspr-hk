// D4 · Follow-ups: flags only, in the patient's words and voice. Call back / Seen.
import { ClipChip } from '../components/VoiceBubble';
import { PATIENTS } from '../components/demoData';
import { fmtTimeAmPm, useStore } from '../store';
import { TabBar, TopBar } from './parts';

export function FollowUpsScreen() {
  const flags = useStore((s) => s.flags);
  const seen = useStore((s) => s.setFlagSeen);
  const open = flags.filter((f) => !f.seen).length;
  return (
    <>
      <div data-testid="doctor-followups" className="no-scrollbar flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-3.5 pt-1.5">
        <TopBar />
        <div>
          <div className="text-[28px] font-bold leading-[1.1]">Follow-ups</div>
          <div className="mt-0.5 text-[12.5px] text-muted">{open ? `${open} needs you` : 'All clear'}</div>
        </div>
        {flags.map((f) => {
          const p = PATIENTS.find((x) => x.id === f.patientId);
          return (
            <div
              key={f.id}
              data-testid="flag-card"
              className="card anim-rise flex-none"
              style={f.seen ? { opacity: 0.6 } : { background: 'var(--flag, #FBE3D9)', borderColor: '#F3C3B0' }}
            >
              <div className="flex items-center gap-2">
                <span className="av" style={{ background: p?.color ?? 'var(--leaf)', width: 28, height: 28 }}>
                  {f.patientName[0]}
                </span>
                <b>{f.patientName}</b>
                <span className="flex-1" />
                <span className="mono text-[11px] text-muted">{fmtTimeAmPm(f.at)}</span>
              </div>
              <div className="my-1.5 text-[14px]">
                "{f.words}" <span className="text-[12px] text-muted">{f.gloss}</span>
              </div>
              <ClipChip
                clip={{ src: f.audioUrl, start: f.audioStart, duration: f.durationSec ?? 4 }}
                bars={14}
                width={90}
                seedKey={f.id}
              />
              <div className="mt-2 flex gap-1.5">
                <button className="chip dark" onClick={() => seen(f.id)}>
                  📞 Call back
                </button>
                <button className="chip" onClick={() => seen(f.id)}>
                  {f.seen ? '✓ Seen' : 'Seen'}
                </button>
              </div>
            </div>
          );
        })}
        <div className="flex-1" />
      </div>
      <TabBar />
    </>
  );
}
