/**
 * Dec 10 (Part 5): when the teacher's page saves the whiteboard to the server
 * (POST /whiteboard {action:'snap'}, the copy late joiners and reconnecting
 * students get when the teacher's device cannot answer).
 *
 * Before: every 5 s while the board changed, fire-and-forget. On Dec 9 one
 * class with a big board (83–480 KB per save) had 74 saves time out after
 * 30 s: new saves started while old ones were still uploading, on the same
 * upload the teacher's voice and camera use.
 *
 * Now:
 * - one save at a time; changes made meanwhile are saved once it finishes;
 * - bigger boards are saved less often (5 s / 10 s / 20 s);
 * - after a failed save, wait 10 s, 20 s, 40 s, then 60 s at most, until
 *   one succeeds;
 * - a save that takes longer than 25 s is given up (and counts as failed).
 */
export const WB_SNAP_BASE_MS = 5_000;
export const WB_SNAP_MID_BYTES = 100_000;
export const WB_SNAP_BIG_BYTES = 300_000;
export const WB_SNAP_FAIL_FIRST_MS = 10_000;
export const WB_SNAP_FAIL_MAX_MS = 60_000;
export const WB_SNAP_TIMEOUT_MS = 25_000;

/** Wait before the next save, from the last save's size and the failures in a row. */
export function wbSnapDelayMs(lastBytes: number, failures: number): number {
  const bySize = lastBytes >= WB_SNAP_BIG_BYTES ? 4 * WB_SNAP_BASE_MS : lastBytes >= WB_SNAP_MID_BYTES ? 2 * WB_SNAP_BASE_MS : WB_SNAP_BASE_MS;
  if (failures <= 0) return bySize;
  const back = Math.min(WB_SNAP_FAIL_MAX_MS, WB_SNAP_FAIL_FIRST_MS * 2 ** (failures - 1));
  return Math.max(bySize, back);
}

export type WbSnapStoreDeps = {
  /** Build the packets (base64) to save. */
  build: () => Promise<string[]>;
  /** Send them; resolves true when the server stored them. */
  send: (packets: string[], signal: AbortSignal) => Promise<boolean>;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (t: unknown) => void;
  now?: () => number;
};

/**
 * Scheduler. `changed()` on every board change; `dispose()` on unmount.
 * `saveSoon(ms)` asks for a save after `ms` (used once on open).
 */
export function createWbSnapStore(deps: WbSnapStoreDeps) {
  let timer: unknown = null;
  let inFlight = false;
  let dirty = false;
  let disposed = false;
  let lastBytes = 0;
  let failures = 0;

  const schedule = (ms: number) => {
    if (disposed || timer !== null || inFlight) return;
    timer = deps.setTimer(() => {
      timer = null;
      void run();
    }, ms);
  };

  const run = async () => {
    if (disposed || inFlight) return;
    inFlight = true;
    dirty = false;
    const ctl = new AbortController();
    const kill = deps.setTimer(() => ctl.abort(), WB_SNAP_TIMEOUT_MS);
    let ok = false;
    try {
      const packets = await deps.build();
      lastBytes = packets.reduce((n, p) => n + p.length, 0);
      ok = await deps.send(packets, ctl.signal);
    } catch {
      ok = false;
    } finally {
      deps.clearTimer(kill);
      inFlight = false;
    }
    failures = ok ? 0 : failures + 1;
    // Changes made during the save, or a failed save: save again later.
    if (dirty || !ok) schedule(wbSnapDelayMs(lastBytes, failures));
  };

  return {
    changed() {
      dirty = true;
      schedule(wbSnapDelayMs(lastBytes, failures));
    },
    saveSoon(ms: number) {
      dirty = true;
      schedule(ms);
    },
    dispose() {
      disposed = true;
      if (timer !== null) deps.clearTimer(timer);
      timer = null;
    },
    /** For tests. */
    get state() {
      return { inFlight, dirty, failures, lastBytes, scheduled: timer !== null };
    },
  };
}
