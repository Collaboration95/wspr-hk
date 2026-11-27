// One voice-note player for the phone: the doctor's recording if present, else the transcript via TTS.
import type { ChatMessage } from '../../shared/types';
import { usePatientUi } from './session';
import { say, stopTalking } from './voice';

let audio: HTMLAudioElement | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let run = 0;

/** Rough spoken length of a transcript, in seconds. */
export const estimateSecs = (text = '') => Math.max(3, Math.round(text.trim().split(/\s+/).length * 0.48));

export function stopNote() {
  run++;
  if (timer) clearInterval(timer);
  timer = null;
  if (audio) {
    audio.pause();
    audio = null;
  }
  if (usePatientUi.getState().playingId) stopTalking();
  usePatientUi.getState().setPlaying(null);
}

export function toggleNote(m: ChatMessage) {
  if (usePatientUi.getState().playingId === m.id) return stopNote();
  void playNote(m);
}

export async function playNote(m: ChatMessage): Promise<void> {
  stopNote();
  const my = ++run;
  const ui = usePatientUi.getState();
  ui.setPlaying(m.id, 0);

  if (m.audioUrl) {
    const a = new Audio(m.audioUrl);
    audio = a;
    a.ontimeupdate = () => {
      if (my === run && a.duration && isFinite(a.duration)) usePatientUi.getState().setPlaying(m.id, a.currentTime / a.duration);
    };
    await new Promise<void>((resolve) => {
      a.onended = () => resolve();
      a.onerror = () => resolve();
      a.play().catch(() => resolve());
    });
  } else {
    const secs = estimateSecs(m.text);
    const t0 = Date.now();
    timer = setInterval(() => {
      if (my === run) usePatientUi.getState().setPlaying(m.id, Math.min(0.97, (Date.now() - t0) / (secs * 1000)));
    }, 120);
    await say(m.text ?? '', `note:${m.id}`);
  }
  if (my === run) {
    if (timer) clearInterval(timer);
    timer = null;
    audio = null;
    usePatientUi.getState().setPlaying(null);
  }
}
