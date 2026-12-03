/**
 * Student voice levelling on the teacher's side (Dec 4, #109 B).
 *
 * Students sit at very different distances from cheap mics, so one shouts
 * and the next whispers. While a student speaks, a slow average of their
 * level is kept; loud voices are turned down towards a common target. Only
 * downwards (an <audio> element cannot go above 100 %) and never below
 * MIN_GAIN, so nobody becomes inaudible. Nothing changes what is sent.
 */
export const LEVEL_TARGET = 0.3;
export const MIN_GAIN = 0.5;
const ALPHA = 0.15;

export type LevelState = { avg: number | null; gain: number };

/** Next state from one level sample (0..1, LiveKit audioLevel) while speaking. */
export function levelStep(s: LevelState, level: number, speaking: boolean): LevelState {
  if (!speaking || !(level > 0.02)) return s;
  const avg = s.avg === null ? level : s.avg + ALPHA * (level - s.avg);
  const want = avg > LEVEL_TARGET ? Math.max(MIN_GAIN, LEVEL_TARGET / avg) : 1;
  // Ease towards the new gain so changes are not heard as jumps.
  const gain = Math.round((s.gain + 0.3 * (want - s.gain)) * 100) / 100;
  return { avg, gain };
}

export const freshLevel = (): LevelState => ({ avg: null, gain: 1 });
