import { useEffect, useRef } from 'react';
import { useStore } from '../store';

/** Calls cb when the store is reset ("Reset demo"), i.e. everything goes back to empty at once. */
export function useOnReset(cb: () => void) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(
    () =>
      useStore.subscribe((s, prev) => {
        const emptyNow =
          s.phase === 'idle' && !s.plan && !s.transcript && !s.doctorAudioUrl && !s.messages.length && !s.doses.length;
        const hadSomething =
          !!prev.plan || !!prev.transcript || !!prev.doctorAudioUrl || prev.messages.length > 0 || prev.doses.length > 0;
        if (emptyNow && hadSomething) ref.current();
      }),
    [],
  );
}
