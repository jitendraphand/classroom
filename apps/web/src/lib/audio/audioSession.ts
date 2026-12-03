/**
 * iPhone / iPad audio routing (Dec 4, #109 A/C). Safari 17+ exposes
 * navigator.audioSession: while the mic is open the page is a call
 * ("play-and-record"); with the mic closed it is a listener ("playback"),
 * which plays through the loudspeaker at full media volume instead of the
 * quiet earpiece. Other browsers: no-op.
 */
type SessionType = 'auto' | 'playback' | 'play-and-record';
type AudioSessionApi = { type: SessionType };

let current: SessionType | null = null;

export function setAudioSessionType(type: SessionType): void {
  const s = (typeof navigator !== 'undefined' ? (navigator as Navigator & { audioSession?: AudioSessionApi }).audioSession : undefined) ?? null;
  if (!s || current === type) return;
  try {
    s.type = type;
    current = type;
  } catch {
    /* not allowed here: leave the browser's choice */
  }
}

/** Mic about to open (before getUserMedia) or closed again. */
export function audioSessionForMic(open: boolean): void {
  setAudioSessionType(open ? 'play-and-record' : 'playback');
}
