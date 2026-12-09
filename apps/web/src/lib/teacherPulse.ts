/**
 * Teacher pulse (Dec 9, Part G3): the teacher's page sends a tiny lossy data
 * packet once a second. A student who stops hearing it for PULSE_STALL_MS
 * knows the teacher's link is in trouble seconds before LiveKit says so
 * (LiveKit kept the teacher's quality "excellent" through an 8 s outage in
 * local tests, and the teacher stays in the room for ~15 s+).
 *
 * Students only use it once they have heard at least one pulse from this
 * teacher, so a teacher client that does not send it (the native apps, on
 * hold) never makes students show a false "reconnecting".
 *
 * Packet: topic `t-pulse`, body `{"v":1}` (≈10 bytes, lossy). Students cannot
 * send data (no grant), and receivers accept it from a teacher identity only.
 */
export const PULSE_TOPIC = 't-pulse';
export const PULSE_EVERY_MS = 1_000;
export const PULSE_STALL_MS = 3_000;

/** `{"v":1}` as bytes. */
export function pulsePayload(): Uint8Array<ArrayBuffer> {
  return new Uint8Array([123, 34, 118, 34, 58, 49, 125]);
}

/** A pulse is late: the teacher's link is in trouble. */
export function pulseStalled(opts: { seen: boolean; lastAt: number; now: number; stallMs?: number }): boolean {
  return opts.seen && opts.now - opts.lastAt >= (opts.stallMs ?? PULSE_STALL_MS);
}

/**
 * Call `fn` every `ms`, also while the tab is hidden (the teacher sharing
 * another window): a dedicated worker's timer is not throttled like the
 * page's. Falls back to setInterval. Returns a stop function.
 */
export function startTicker(ms: number, fn: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  try {
    if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL?.createObjectURL === 'function') {
      const src = `setInterval(function(){postMessage(0)},${Math.max(100, Math.round(ms))});`;
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      const w = new Worker(url);
      w.onmessage = () => fn();
      return () => {
        w.terminate();
        URL.revokeObjectURL(url);
      };
    }
  } catch {
    /* CSP or no workers: page timer below */
  }
  const iv = window.setInterval(fn, ms);
  return () => window.clearInterval(iv);
}
