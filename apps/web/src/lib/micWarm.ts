/**
 * Instant unmute (Dec 1): once a microphone has been published, a self-mute
 * keeps it published but muted (LiveKit mute: no audio is sent and the server
 * forwards nothing), so the next unmute is immediate. Before, every unmute
 * opened the device, started noise removal and published a new track, which
 * cut off the first part of what was said.
 *
 * Not kept warm:
 * - a teacher mute (the server takes the permission away; the track goes);
 * - phones and tablets: an open microphone keeps them in "call" audio mode
 *   (quieter, earpiece-style playback of the class), so they release it as
 *   before.
 */
export function phoneLikeDevice(ua: string, maxTouchPoints = 0): boolean {
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  // iPadOS reports a desktop Safari user agent.
  return /Macintosh/i.test(ua) && maxTouchPoints > 1;
}

export function keepMicWarmOnMute(opts: { mutedByTeacher: boolean; ua: string; maxTouchPoints?: number }): boolean {
  if (opts.mutedByTeacher) return false;
  return !phoneLikeDevice(opts.ua, opts.maxTouchPoints ?? 0);
}
