// Mic level (0..1) per side, outside React state: written ~60×/s by captures, polled by <LiveWaveform>.
export type Side = 'doctor' | 'patient';
const levels: Record<Side, number> = { doctor: 0, patient: 0 };
export const setLevel = (side: Side, l: number) => void (levels[side] = Math.max(0, Math.min(1, l)));
export const getLevel = (side: Side) => () => levels[side];
