/**
 * Camera hold-over across a rejoin (Dec 9, Part G2).
 *
 * A rejoin mounts the class view again. Before, the camera device was closed
 * on the way out and opened again on the way in: up to a second of extra
 * "camera off" for students, and on some laptops the light flickering. Now
 * the live camera stream is parked for a few seconds when the publisher
 * unmounts with the camera still wanted, and the next mount takes it back
 * (same camera choice only). Not taken in time → it is stopped, so the
 * camera light never stays on by mistake.
 */
export const CAMERA_PARK_MS = 8_000;

type Parked = { stream: MediaStream; key: string; timer: ReturnType<typeof setTimeout> };
let parked: Parked | null = null;

function stopAll(stream: MediaStream) {
  stream.getTracks().forEach((t) => {
    try {
      t.stop();
    } catch {
      /* already stopped */
    }
  });
}

const live = (s: MediaStream) => s.getVideoTracks().some((t) => t.readyState === 'live');

export function parkCamera(stream: MediaStream, choiceKey: string, ms = CAMERA_PARK_MS): void {
  if (parked && parked.stream !== stream) {
    clearTimeout(parked.timer);
    stopAll(parked.stream);
  }
  if (!live(stream)) {
    stopAll(stream);
    parked = null;
    return;
  }
  const timer = setTimeout(() => {
    if (parked?.stream === stream) {
      parked = null;
      stopAll(stream);
    }
  }, ms);
  parked = { stream, key: choiceKey, timer };
}

/** The parked stream for this camera choice (and it is no longer parked), or null. */
export function takeParkedCamera(choiceKey: string): MediaStream | null {
  const p = parked;
  if (!p) return null;
  parked = null;
  clearTimeout(p.timer);
  if (p.key !== choiceKey || !live(p.stream)) {
    stopAll(p.stream);
    return null;
  }
  return p.stream;
}
