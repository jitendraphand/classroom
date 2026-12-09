/**
 * Run-4 fix (30 s network drop): LiveKit's own reconnect gives up after
 * ~10 attempts (well under 30 s of outage), after which the room was left
 * disconnected and the student sat on "Waiting for teacher screen…" with
 * dead peer connections. The classroom now rejoins by itself: it waits for
 * the network, fetches a FRESH token and mounts a NEW Room (new peer
 * connections), retrying with backoff until it works. The share is then
 * resubscribed by the normal subscription logic.
 */

/** Disconnect reasons (livekit-client DisconnectReason numbers) that must NOT auto-rejoin. */
export const NO_REJOIN_REASONS = {
  CLIENT_INITIATED: 1,
  DUPLICATE_IDENTITY: 2,
  PARTICIPANT_REMOVED: 4,
  ROOM_DELETED: 5,
} as const;

export function shouldAutoRejoin(reason: number | undefined, opts: { leaving: boolean }): boolean {
  if (opts.leaving) return false;
  if (reason === undefined) return true;
  return !Object.values(NO_REJOIN_REASONS).includes(reason as 1);
}

/**
 * Backoff for rejoin attempt n (0-based): 1 s, 2 s, 4 s, 8 s, 16 s, then every
 * 30 s, with ±50% jitter. The wide jitter matters at 2,000 students: after a
 * mass drop the rejoins must spread out instead of hitting /token and the SFU
 * in one wave (load test 2026-10-22: reconnect storm).
 */
export function rejoinDelayMs(attempt: number, rand: () => number = Math.random): number {
  const base = Math.min(REJOIN_MAX_DELAY_MS, 1000 * 2 ** Math.min(16, Math.max(0, attempt)));
  const jitter = 0.5 + rand();
  return Math.round(base * jitter);
}
export const REJOIN_MAX_DELAY_MS = 30_000;

/**
 * Backoff after the first LiveKit connect of a mount failed (join ramp:
 * trial 2 had 83 connect timeouts at 1,200–1,400 students while LiveKit ran
 * at 1600–2200% CPU). `failures` counts consecutive failed connects (≥ 1) and
 * is only reset once a connect succeeds, so a student whose retry also fails
 * waits longer each time (2 s, 4 s, 8 s … 45 s) instead of re-hitting the SFU
 * every second. Jitter 50–100% keeps retries from lining up.
 */
export const CONNECT_RETRY_BASE_MS = 2_000;
export const CONNECT_RETRY_MAX_MS = 45_000;
export function connectRetryDelayMs(failures: number, rand: () => number = Math.random): number {
  const f = Math.max(1, Math.floor(failures) || 1);
  const cap = Math.min(CONNECT_RETRY_MAX_MS, CONNECT_RETRY_BASE_MS * 2 ** Math.min(16, f - 1));
  return Math.round(cap * (0.5 + 0.5 * Math.min(1, Math.max(0, rand()))));
}

/**
 * Part H (Dec 9): a student whose connects keep failing stops retrying on
 * their own and sees what to try instead (another network or browser). Dec 8
 * logs had students retrying for the whole class, each attempt a full join on
 * the SFU. "Try again" starts a fresh count. Teachers are never capped.
 *
 * Both limits must be reached: at least STUDENT_CONNECT_FAIL_CAP failures in
 * a row AND at least STUDENT_CONNECT_GIVE_UP_MS since the first of them.
 * Counting failures alone was wrong (fixed Dec 9): with the backoff above the
 * waits before the 5th failure add up to only 15–30 s, so when the SFU refused
 * connects at once (busy class start, a brief network drop) a student gave up
 * after ~15–30 s instead of minutes. Connects that time out (20 s each) still
 * end at about 2.5 min, not much later than before.
 */
export const STUDENT_CONNECT_FAIL_CAP = 5;
export const STUDENT_CONNECT_GIVE_UP_MS = 150_000;
export function stopRetrying(isTeacher: boolean, failures: number, sinceFirstFailureMs: number): boolean {
  return !isTeacher && failures >= STUDENT_CONNECT_FAIL_CAP && sinceFirstFailureMs >= STUDENT_CONNECT_GIVE_UP_MS;
}

/**
 * livekit-client ReconnectPolicy: jittered exponential backoff for the SDK's
 * own resume / full-reconnect attempts. The SDK default retries on a fixed
 * schedule, so thousands of clients dropped together retry in lockstep (and
 * collide as "participant with same identity" on the SFU). First retry
 * 0.3–1.5 s, then doubling to 15 s with full jitter; gives up after ~60 s and
 * lets the classroom rejoin with a fresh token (rejoinDelayMs).
 */
export function classroomReconnectPolicy(rand: () => number = Math.random) {
  return {
    nextRetryDelayInMs(ctx: { retryCount: number; elapsedMs: number }): number | null {
      if (ctx.elapsedMs > 60_000 || ctx.retryCount >= 12) return null;
      if (ctx.retryCount === 0) return Math.round(300 + rand() * 1200);
      const cap = Math.min(15_000, 500 * 2 ** ctx.retryCount);
      return Math.round(cap / 2 + rand() * (cap / 2));
    },
  };
}

/**
 * A DUPLICATE_IDENTITY disconnect that arrives while this tab is itself
 * rejoining, or right after it connected, is the SFU evicting our own stale
 * session (the old connection of this same tab), not another device. Ignore it
 * instead of showing "opened on another device".
 */
export function isOwnStaleDuplicate(opts: { rejoining: boolean; connectedAt: number | null; now: number }): boolean {
  if (opts.rejoining) return true;
  return opts.connectedAt != null && opts.now - opts.connectedAt < 15_000;
}

/** A room stuck in Reconnecting/SignalReconnecting this long is torn down and rejoined. */
export const STUCK_RECONNECT_MS = 25_000;

/**
 * Teacher continuity (Dec 9, Part G2). There is one teacher per class, so the
 * stampede reasons behind the student timings do not apply, and every second
 * the teacher is away the class stops:
 * - a stuck reconnect is torn down after 15 s, not 25 s;
 * - the first rejoin attempt starts at once (100–300 ms), and later attempts
 *   back off to at most 3 s, not 30 s;
 * - a rejoin's token request gives up after 5 s. Without a limit, a request
 *   sent while the network was cut hung on TCP retry back-off and the class
 *   came back about 8 s after the network did (60 s cut test, Dec 9).
 */
export const TEACHER_STUCK_RECONNECT_MS = 15_000;
export const TEACHER_REJOIN_MAX_DELAY_MS = 3_000;
export const REJOIN_TOKEN_TIMEOUT_MS = 5_000;

/**
 * A teacher rejoin reconnects with the token it already holds while that token
 * has at least this long left, instead of asking the server for a new one
 * first. After a network cut the browser's HTTP requests to the app can stay
 * stuck behind TCP retry back-off and the per-host connection limit for 20 s
 * or more after the network is back (60 s cut test, Dec 9); LiveKit's own
 * connection does not wait on them. A fresh token is still fetched in the
 * background, so an ended class or a newer sign-in still stops this tab.
 */
export const TEACHER_TOKEN_REUSE_MARGIN_S = 120;

/** Seconds since the epoch at which a LiveKit JWT expires, or null when unreadable. */
export function jwtExpiry(token: string): number | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as { exp?: unknown };
    return typeof json.exp === 'number' && Number.isFinite(json.exp) ? json.exp : null;
  } catch {
    return null;
  }
}

/** Can this token be reused for a teacher rejoin right now? */
export function tokenReusableForRejoin(token: string | undefined, nowMs: number, marginS = TEACHER_TOKEN_REUSE_MARGIN_S): boolean {
  if (!token) return false;
  const exp = jwtExpiry(token);
  return exp != null && exp - nowMs / 1000 > marginS;
}

/**
 * Does the LiveKit server answer right now? A plain GET to its root (LiveKit
 * replies "OK"); opaque (no-cors) is enough, only reaching it matters. A
 * teacher rejoin waits for this before it starts a new connection: a connect
 * begun while the network is cut sits in TCP retry back-off and could take
 * 15 s or more after the network is back (Dec 9 cut tests).
 */
export const LIVEKIT_PROBE_TIMEOUT_MS = 2_500;
export function livekitProbeUrl(wsUrl: string): string | null {
  try {
    const u = new URL(wsUrl.replace(/^ws(s?):/i, 'http$1:'));
    return `${u.origin}/`;
  } catch {
    return null;
  }
}
export async function livekitAnswers(wsUrl: string, timeoutMs = LIVEKIT_PROBE_TIMEOUT_MS): Promise<boolean> {
  const url = livekitProbeUrl(wsUrl);
  if (!url) return true; // cannot tell: do not block the rejoin
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    await fetch(url, { mode: 'no-cors', cache: 'no-store', signal: ac.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function stuckReconnectMs(isTeacher: boolean): number {
  return isTeacher ? TEACHER_STUCK_RECONNECT_MS : STUCK_RECONNECT_MS;
}

export function teacherRejoinDelayMs(attempt: number, rand: () => number = Math.random): number {
  if (attempt <= 0) return Math.round(100 + rand() * 200);
  const base = Math.min(TEACHER_REJOIN_MAX_DELAY_MS, 500 * 2 ** Math.min(8, attempt));
  return Math.round(base * (0.75 + rand() * 0.5));
}

/** HTTP status from /token → what to do. */
export function rejoinOutcome(status: number): 'ok' | 'ended' | 'stop' | 'retry' {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 410) return 'ended';
  if (status === 401 || status === 403 || status === 404) return 'stop';
  return 'retry';
}
