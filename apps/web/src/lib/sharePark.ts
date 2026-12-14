/**
 * Screen share hold-over across a teacher rejoin (Dec 14, live test of Dec 13).
 *
 * A rejoin mounts the class view again with a new Room. Before, the share was
 * lost on the way out: on a weak uplink a tab share died 20–35 s after it
 * started (the connection stalled, the teacher page rejoined after 15 s) and
 * students were left on "Waiting for teacher screen" until the teacher shared
 * again. Now the live capture (and its tab sound) is parked when the class
 * view unmounts with the share still wanted, and the next mount publishes it
 * again on the new Room, without a new screen picker.
 *
 * Only the raw capture is parked: LiveKit publishes clones (or the mask's
 * output), so stopping the old Room's tracks never ends the capture. A share
 * that nobody takes back in time is stopped, so Chrome's "sharing" bar never
 * stays on by mistake. Same idea as lib/cameraPark.
 */
export const SHARE_PARK_MS = 120_000;

export type ParkedShare = {
  video: MediaStreamTrack;
  audio: MediaStreamTrack | null;
  /** 'browser' | 'window' | 'monitor' | '' (getSettings().displaySurface). */
  surface: string;
  videoMode: boolean;
};

let parked: (ParkedShare & { timer: ReturnType<typeof setTimeout>; onEnded: () => void }) | null = null;

function stopTrack(t: MediaStreamTrack | null | undefined) {
  try {
    t?.stop();
  } catch {
    /* already stopped */
  }
}

function clear(stop: boolean) {
  const p = parked;
  if (!p) return;
  parked = null;
  clearTimeout(p.timer);
  p.video.removeEventListener('ended', p.onEnded);
  if (stop) {
    stopTrack(p.video);
    stopTrack(p.audio);
  }
}

export function parkShare(share: ParkedShare, ms = SHARE_PARK_MS): void {
  if (parked && parked.video !== share.video) clear(true);
  if (share.video.readyState !== 'live') {
    stopTrack(share.video);
    stopTrack(share.audio);
    return;
  }
  // The teacher pressed Chrome's "Stop sharing" while the class was rejoining.
  const onEnded = () => {
    if (parked?.video === share.video) clear(true);
  };
  share.video.addEventListener('ended', onEnded, { once: true });
  const timer = setTimeout(() => {
    if (parked?.video === share.video) clear(true);
  }, ms);
  parked = { ...share, timer, onEnded };
}

/** The parked share (and it is no longer parked), or null when there is none or it ended. */
export function takeParkedShare(): ParkedShare | null {
  const p = parked;
  if (!p) return null;
  clear(false);
  if (p.video.readyState !== 'live') {
    stopTrack(p.video);
    stopTrack(p.audio);
    return null;
  }
  const audio = p.audio && p.audio.readyState === 'live' ? p.audio : null;
  if (p.audio && !audio) stopTrack(p.audio);
  return { video: p.video, audio, surface: p.surface, videoMode: p.videoMode };
}

/** Whether a share is parked now (for the first room-state check). */
export function hasParkedShare(): boolean {
  return !!parked && parked.video.readyState === 'live';
}

/** The class is over or this tab stopped: end a parked share now. */
export function dropParkedShare(): void {
  clear(true);
}
