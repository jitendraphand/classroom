/**
 * Teacher hold (Dec 9, Part G3): what a student sees while the teacher's
 * connection is weak or briefly gone.
 *
 * Before: the teacher's video vanished the moment the teacher's tracks
 * dropped (the screen share stage went blank, the camera tile went dark),
 * even though the class picks up again a few seconds later. Now the student
 * keeps the last good frame of the teacher's screen or camera with a calm
 * "reconnecting" banner, and the class never looks ended.
 *
 * Pure decisions here; the browser part is components/classroom/TeacherHold.
 */

/** The frozen frame is shown at most this long; the banner stays until the teacher is back. */
export const HOLD_FRAME_MAX_MS = 45_000;
/** Once the teacher is back, release after the video plays, or after this long anyway. */
export const HOLD_RELEASE_AFTER_MS = 4_000;

export type HoldSignals = {
  /** This student's own connection is up (their own drop has its own notice). */
  connected: boolean;
  /** A teacher identity is in the room now. */
  teacherPresent: boolean;
  /** The teacher was in the room earlier in this connection. */
  teacherWasPresent: boolean;
  /** LiveKit reports the teacher's connection quality as lost. */
  teacherQualityLost: boolean;
  /** The teacher left on purpose (Leave: CLIENT_INITIATED), not a drop. */
  teacherLeftOnPurpose: boolean;
};

/** Should a hold start (or continue) now? */
export function teacherLinkTrouble(s: HoldSignals): boolean {
  if (!s.connected) return false;
  if (s.teacherPresent) return s.teacherQualityLost;
  return s.teacherWasPresent && !s.teacherLeftOnPurpose;
}

/** May a running hold be released? */
export function canReleaseHold(opts: { trouble: boolean; teacherVideoPlaying: boolean; okForMs: number }): boolean {
  if (opts.trouble) return false;
  return opts.teacherVideoPlaying || opts.okForMs >= HOLD_RELEASE_AFTER_MS;
}

/** Show the frozen frame (not just the banner)? */
export function showHoldFrame(opts: { hasFrame: boolean; frameWanted: boolean; holdForMs: number }): boolean {
  return opts.hasFrame && opts.frameWanted && opts.holdForMs <= HOLD_FRAME_MAX_MS;
}

export function holdBannerText(holdForMs: number): string {
  return holdForMs <= HOLD_FRAME_MAX_MS
    ? "Your teacher's connection is weak. Reconnecting… stay in the class."
    : "Your teacher's connection dropped. The class continues as soon as they are back.";
}
