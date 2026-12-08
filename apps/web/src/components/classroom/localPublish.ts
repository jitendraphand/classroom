/**
 * Local track publish helpers: one publish/unpublish at a time per page, and
 * safe stop of captured tracks. (Split out of ClassroomRoom.tsx.)
 */
import { LocalVideoTrack, LocalAudioTrack } from 'livekit-client';

/** Release a local track. LocalVideoTrack.stop throws if a simulcast MediaStreamTrack is null. */
export function safeStop(track: LocalVideoTrack | LocalAudioTrack | null | undefined) {
  if (!track) return;
  if (track instanceof LocalVideoTrack) {
    track.simulcastCodecs.forEach((info) => {
      try {
        const raw = info?.mediaStreamTrack;
        if (raw && raw.readyState !== 'ended') raw.stop();
      } catch {
        /* already stopped */
      }
    });
  }
  try {
    const raw = track.mediaStreamTrack;
    if (raw && raw.readyState !== 'ended') raw.stop();
  } catch {
    /* media track already released */
  }
  try {
    track.stop();
  } catch {
    /* simulcast mediaStreamTrack already null */
  }
}

export function simulcastMediaTracks(track: LocalVideoTrack | LocalAudioTrack): MediaStreamTrack[] {
  if (!(track instanceof LocalVideoTrack)) return [];
  const tracks: MediaStreamTrack[] = [];
  track.simulcastCodecs.forEach((info) => {
    if (info?.mediaStreamTrack) tracks.push(info.mediaStreamTrack);
  });
  return tracks;
}

/**
 * Negotiate the unpublish before the media track ends. The default path stops
 * the track first, which throws once a simulcast MediaStreamTrack is null and
 * ends the remote subscription before publication metadata arrives.
 */
export async function unpublishThenStop(
  localParticipant: {
    unpublishTrack: (
      track: LocalVideoTrack | LocalAudioTrack,
      stopOnUnpublish?: boolean
    ) => Promise<unknown>;
  },
  track: LocalVideoTrack | LocalAudioTrack
) {
  const simulcast = simulcastMediaTracks(track);
  try {
    await localParticipant.unpublishTrack(track, false);
  } catch {
    /* already unpublished */
  }
  for (const raw of simulcast) {
    try {
      if (raw.readyState !== 'ended') raw.stop();
    } catch {
      /* already stopped */
    }
  }
  safeStop(track);
}

/**
 * One local publish or unpublish at a time. A second offer that starts before
 * the first answer arrives times out; LiveKit then reconnects and unpublishes
 * the screen share, which used to close the teacher's controls.
 */
export let localPublishChain: Promise<void> = Promise.resolve();

/**
 * Longest one step may hold the queue (Dec 6, #113). A step that never
 * settles (a device or negotiation that hangs while the class tab is hidden)
 * used to block every later mic / camera change: the toolbar said "muted"
 * while the old state stayed live. After this the next step runs anyway; the
 * slow one still finishes (its own checks drop stale work).
 */
export const PUBLISH_STEP_MAX_MS = 15_000;

export function enqueueLocalPublish(task: () => Promise<void>): Promise<void> {
  const run = localPublishChain.catch(() => undefined).then(task);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const watchdog = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      console.warn('local publish step is slow; letting the next one run');
      resolve();
    }, PUBLISH_STEP_MAX_MS);
  });
  localPublishChain = Promise.race([
    run.then(
      () => undefined,
      () => undefined
    ),
    watchdog,
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
  return run;
}

/**
 * A muted microphone sends nothing at all (Dec 6, #113): besides LiveKit's
 * mute (the device track disabled, the server told), the sender stops
 * carrying the track. Audio processors (noise removal, the share sound duck)
 * produce their own output track; this makes sure none of it leaves.
 */
export async function silenceMutedMic(track: LocalAudioTrack | null | undefined): Promise<void> {
  if (!track) return;
  try {
    if (!track.isMuted) await track.mute();
    // A processor change re-attaches its output to the sender even while
    // paused, so pause again from scratch.
    if (track.isUpstreamPaused && track.sender?.track) await track.resumeUpstream();
    if (!track.isUpstreamPaused) await track.pauseUpstream();
  } catch (e) {
    console.warn('mic silence', e);
  }
}

/** Is a muted mic really silent on the wire? (for the self-check). */
export function micLeaking(track: LocalAudioTrack | null | undefined): boolean {
  if (!track) return false;
  if (!track.isMuted || !track.isUpstreamPaused) return true;
  return !!track.sender?.track;
}

/**
 * Phones and tablets (Dec 9, Part G): self-mute keeps the publication but
 * releases the microphone device (LiveKit stop-on-mute), so the phone leaves
 * call audio mode exactly as before, without unpublishing. The next unmute
 * re-opens the device inside the SAME publication (no new track: before,
 * every phone unmute published a new track, which grew every subscriber's
 * session description; see docs/CURRENT_STATE.md "Media").
 */
export async function releaseMutedMic(track: LocalAudioTrack | null | undefined): Promise<void> {
  if (!track) return;
  track.stopOnMute = true;
  await silenceMutedMic(track);
  releasedMics.add(track);
}

/** Mics muted with their device released (see releaseMutedMic). */
export const releasedMics = new WeakSet<LocalAudioTrack>();

/** Undo silenceMutedMic / releaseMutedMic: send the (processed) mic again and unmute. */
export async function resumeMic(track: LocalAudioTrack): Promise<void> {
  if (releasedMics.has(track)) {
    // Re-open the device first, then put it back on the sender.
    if (track.isMuted) await track.unmute();
    if (track.isUpstreamPaused) await track.resumeUpstream();
    track.stopOnMute = false;
    releasedMics.delete(track);
    return;
  }
  if (track.isUpstreamPaused) await track.resumeUpstream();
  if (track.isMuted) await track.unmute();
}

/** Our mic is still the published one; a released (muted, device closed) mic counts. */
export function micStillPublished(track: LocalAudioTrack, published: unknown): boolean {
  return published === track && releasedMics.has(track) && track.isMuted;
}
