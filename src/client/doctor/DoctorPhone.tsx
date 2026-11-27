// The doctor's phone: Today / Follow-ups tabs, and the visit flow (listening → review → sent).
import { Mascot } from '../components/Mascot';
import { PhoneFrame } from '../components/PhoneFrame';
import { patientFor } from '../components/demoData';
import { fmtTime, useStore } from '../store';
import { FollowUpsScreen } from './FollowUpsScreen';
import { ListeningScreen } from './ListeningScreen';
import { ReviewScreen } from './ReviewScreen';
import { TodayScreen } from './TodayScreen';

function SentStamp() {
  const lang = useStore((s) => s.lang);
  const kn = patientFor(lang).lang === 'kn';
  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-cream/90 backdrop-blur-[1px]">
      <Mascot state="happy" size={84} className="anim-bob" />
      <div className="anim-stamp rounded-2xl border-[3px] border-leaf px-4 py-2 text-center text-leaf">
        <div className="text-[20px] font-bold leading-tight">{kn ? 'ಕಳುಹಿಸಲಾಗಿದೆ' : 'அனுப்பியாச்சு'}</div>
        <div className="mono text-[11px] font-semibold uppercase tracking-[0.2em]">Sent</div>
      </div>
    </div>
  );
}

export function DoctorPhone() {
  const phase = useStore((s) => s.phase);
  const tab = useStore((s) => s.tab);
  const clock = useStore((s) => s.clock);
  const inVisit = phase === 'listening' || phase === 'parsing' || phase === 'review' || phase === 'sent';

  let screen;
  if (phase === 'listening' || phase === 'parsing') screen = <ListeningScreen />;
  else if (phase === 'review' || phase === 'sent') screen = <ReviewScreen />;
  else if (tab === 'followups') screen = <FollowUpsScreen />;
  else screen = <TodayScreen />;

  return (
    <PhoneFrame time={fmtTime(clock)} statusBg={inVisit ? 'var(--paper)' : undefined} overlay={phase === 'sent' ? <SentStamp /> : null}>
      {screen}
    </PhoneFrame>
  );
}
