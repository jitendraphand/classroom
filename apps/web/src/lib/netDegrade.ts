/**
 * Teacher on a slow network: step the teacher's media down on their own, tell
 * the teacher, and step back up once the network is good. Pure decisions
 * here; the browser part is components/classroom/TeacherNetGuard.
 *
 * Two independent tracks (Dec 10). Upload trouble and download trouble need
 * different help, so each has its own ladder:
 *
 *   upload    0 normal · 1 teacher camera sent at its lowest layer only ·
 *             2 teacher camera paused (the publication stays)
 *   download  0 normal · 1 student videos paused at the SFU
 *
 * Voice, the whiteboard and the screen share are never touched: they are the
 * class.
 *
 * Why (Dec 9 production logs, 42 teachers, ~880 min): the first version had
 * one ladder that began with "student videos off" and counted LiveKit's
 * "poor" rating. Teachers spent 56% of class time stepped down; 85% of the
 * 336 step-downs had no packet loss or high RTT behind them, only LiveKit
 * "poor" (45% of the time with the camera on, 3% with it off: it rates the
 * camera's layers, not the link) and/or a camera briefly "bandwidth limited".
 * Pausing student videos does not help an upload problem, so teachers lost
 * student videos for nothing. Now: LiveKit's rating is not used, a
 * bandwidth-limited camera counts only after 15 s without a break, any
 * trouble must last 10 s before a step, and upload trouble only touches the
 * teacher's own camera.
 */
export type NetLevel = 0 | 1 | 2 | 3;
export type UpLevel = 0 | 1 | 2;
export type DownLevel = 0 | 1;

/** Bad this long without a break → one step down on that track. */
export const NET_STEP_DOWN_MS = 10_000;
/** The camera must read "bandwidth limited" this long without a break before it counts. */
export const NET_CAM_BW_MS = 15_000;
/** Good this long → one step up. Doubles after a relapse, up to the max. */
export const NET_STEP_UP_MS = 30_000;
export const NET_STEP_UP_MAX_MS = 120_000;
/** A step down this soon after a step up is a relapse. */
export const NET_RELAPSE_MS = 60_000;
/** Ignore the first seconds after (re)connecting: bandwidth estimation ramps up. */
export const NET_WARMUP_MS = 15_000;
/**
 * After an upload step up the camera restarts its layers and the browser's
 * bandwidth estimate ramps up from low (171 → 1,402 kbit/s over ~25 s in the
 * Dec 9 throttle test): the camera reads "bandwidth limited" even on a fast
 * network. During this settle time only packet loss and RTT count.
 */
export const NET_SETTLE_MS = 30_000;

export const NET_LOSS_BAD = 0.08;
export const NET_RTT_BAD_MS = 800;

export type NetSample = {
  at: number;
  connected: boolean;
  /** The browser limits the teacher camera because of bandwidth (all layers on). */
  camBandwidthLimited: boolean;
  /** Fraction of sent packets lost (remote-inbound-rtp), or null. */
  upLoss: number | null;
  /** Round-trip time to the SFU, or null. */
  rttMs: number | null;
  /** Fraction of received video packets lost since the last sample, or null. */
  downLoss: number | null;
};

type Track = {
  badSince: number | null;
  goodSince: number | null;
  waitMs: number;
  lastUpAt: number | null;
};

export type NetState = {
  up: UpLevel;
  down: DownLevel;
  connectedAt: number | null;
  /** Since when the camera has read "bandwidth limited" without a break. */
  camBwSince: number | null;
  upTrack: Track;
  downTrack: Track;
};

const freshTrack = (): Track => ({ badSince: null, goodSince: null, waitMs: NET_STEP_UP_MS, lastUpAt: null });

export function initialNetState(carry: { up: UpLevel; down: DownLevel } = { up: 0, down: 0 }): NetState {
  return { up: carry.up, down: carry.down, connectedAt: null, camBwSince: null, upTrack: freshTrack(), downTrack: freshTrack() };
}

/** Inside the settle time after the last upload step up? */
export function settling(st: NetState, at: number): boolean {
  return st.upTrack.lastUpAt != null && at - st.upTrack.lastUpAt < NET_SETTLE_MS;
}

/**
 * Why a sample counts as bad, per track (empty: good). Logged with each step.
 * `camBwFor` is how long the camera has been bandwidth limited without a break.
 */
export function badReasons(
  s: NetSample,
  camBwFor: number,
  settle = false
): { up: string[]; down: string[] } {
  const up: string[] = [];
  const down: string[] = [];
  if (s.camBandwidthLimited && !settle && camBwFor >= NET_CAM_BW_MS) up.push('cam-bw');
  if (s.upLoss != null && s.upLoss >= NET_LOSS_BAD) up.push(`up-loss ${s.upLoss.toFixed(2)}`);
  if (s.rttMs != null && s.rttMs >= NET_RTT_BAD_MS) up.push(`rtt ${Math.round(s.rttMs)}`);
  if (s.downLoss != null && s.downLoss >= NET_LOSS_BAD) down.push(`down-loss ${s.downLoss.toFixed(2)}`);
  return { up, down };
}

/** One track: a bad or good sample in, the next level and timers out. */
function stepTrack(
  level: number,
  max: number,
  t: Track,
  bad: boolean,
  at: number
): { level: number; t: Track } {
  if (bad) {
    const badSince = t.badSince ?? at;
    if (level < max && at - badSince >= NET_STEP_DOWN_MS) {
      const relapse = t.lastUpAt != null && at - t.lastUpAt < NET_RELAPSE_MS;
      return {
        level: level + 1,
        // The next step down needs its own full stretch of bad samples.
        t: { ...t, badSince: at, goodSince: null, waitMs: relapse ? Math.min(NET_STEP_UP_MAX_MS, t.waitMs * 2) : t.waitMs },
      };
    }
    return { level, t: { ...t, badSince, goodSince: null } };
  }
  const goodSince = t.goodSince ?? at;
  if (level > 0 && at - goodSince >= t.waitMs) {
    return { level: level - 1, t: { ...t, badSince: null, goodSince: at, lastUpAt: at } };
  }
  return { level, t: { ...t, badSince: null, goodSince } };
}

/** One sample in, the next state out. Never skips a level on either track. */
export function stepNet(st: NetState, s: NetSample): NetState {
  if (!s.connected) {
    // Our own drop is handled by the rejoin; keep the levels, restart the clocks.
    return {
      ...st,
      connectedAt: null,
      camBwSince: null,
      upTrack: { ...st.upTrack, badSince: null, goodSince: null },
      downTrack: { ...st.downTrack, badSince: null, goodSince: null },
    };
  }
  const connectedAt = st.connectedAt ?? s.at;
  const camBwSince = s.camBandwidthLimited ? st.camBwSince ?? s.at : null;
  if (s.at - connectedAt < NET_WARMUP_MS) {
    return {
      ...st,
      connectedAt,
      camBwSince: null,
      upTrack: { ...st.upTrack, badSince: null, goodSince: null },
      downTrack: { ...st.downTrack, badSince: null, goodSince: null },
    };
  }
  const why = badReasons(s, camBwSince == null ? 0 : s.at - camBwSince, settling(st, s.at));
  const up = stepTrack(st.up, 2, st.upTrack, why.up.length > 0, s.at);
  const down = stepTrack(st.down, 1, st.downTrack, why.down.length > 0, s.at);
  return {
    up: up.level as UpLevel,
    down: down.level as DownLevel,
    connectedAt,
    // A step changes what the camera sends: its limit reading starts over.
    camBwSince: up.level !== st.up ? null : camBwSince,
    upTrack: up.t,
    downTrack: down.t,
  };
}

/**
 * One number for logs and the admin timeline (0 normal … 3 worst):
 * camera paused 3; camera low and student videos paused 2; either alone 1.
 */
export function netLevelOf(st: { up: UpLevel; down: DownLevel }): NetLevel {
  if (st.up === 2) return 3;
  if (st.up === 1 && st.down === 1) return 2;
  return st.up === 1 || st.down === 1 ? 1 : 0;
}

/** What to apply, for the code that does it. */
export function netActions(st: { up: UpLevel; down: DownLevel }): {
  studentVideosOff: boolean;
  cameraLowOnly: boolean;
  cameraPaused: boolean;
} {
  return { studentVideosOff: st.down >= 1, cameraLowOnly: st.up >= 1, cameraPaused: st.up >= 2 };
}

/** The teacher's notice while stepped down; null when normal. */
export function netNotice(st: { up: UpLevel; down: DownLevel }): string | null {
  const parts: string[] = [];
  if (st.up === 2) parts.push('your camera is paused');
  else if (st.up === 1) parts.push('your camera is sent at low quality');
  if (st.down === 1) parts.push('student videos are paused');
  if (!parts.length) return null;
  const lead = st.up === 2 ? 'Your internet is very slow' : 'Your internet is slow';
  return `${lead}: ${parts.join(' and ')}. Voice, board and screen share continue.`;
}

export const NET_RECOVERED_NOTICE = 'Your internet is better. Video is back to normal.';
