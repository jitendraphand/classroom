/**
 * Teacher on a slow network (Dec 9, Part G4): step the teacher's media down
 * on their own, tell the teacher, and step back up once the network is good.
 *
 *   0  normal
 *   1  stop receiving student videos (the teacher's download has more room)
 *   2  teacher camera sent at its lowest layer only
 *   3  teacher camera paused (the publication stays; no renegotiation)
 *
 * Voice, the whiteboard and the screen share are never touched: they are the
 * class. Pure decisions here; the browser part is
 * components/classroom/TeacherNetGuard.
 */
export type NetLevel = 0 | 1 | 2 | 3;
export const NET_MAX_LEVEL: NetLevel = 3;

/** Bad this long without a break → one step down. */
export const NET_STEP_DOWN_MS = 6_000;
/** Good this long → one step up. Doubles after a relapse, up to the max. */
export const NET_STEP_UP_MS = 30_000;
export const NET_STEP_UP_MAX_MS = 120_000;
/** A step down this soon after a step up is a relapse. */
export const NET_RELAPSE_MS = 60_000;
/** Ignore the first seconds after (re)connecting: bandwidth estimation ramps up. */
export const NET_WARMUP_MS = 15_000;
/**
 * After a step up the camera restarts its layers and the browser's bandwidth
 * estimate ramps up from low (171 → 1,402 kbit/s over ~25 s in the test): the camera reads "bandwidth
 * limited" and LiveKit "poor" even on a fast network (Dec 9 throttle test).
 * During this settle time only packet loss and RTT count.
 */
export const NET_SETTLE_MS = 30_000;

export const NET_LOSS_BAD = 0.08;
export const NET_RTT_BAD_MS = 800;

export type NetSample = {
  at: number;
  connected: boolean;
  /** LiveKit's view of this participant's connection. */
  lkQuality: 'excellent' | 'good' | 'poor' | 'lost' | 'unknown';
  /** The browser limits the teacher camera because of bandwidth. */
  camBandwidthLimited: boolean;
  /** Fraction of sent packets lost (remote-inbound-rtp), or null. */
  upLoss: number | null;
  /** Round-trip time to the SFU, or null. */
  rttMs: number | null;
  /** Fraction of received video packets lost since the last sample, or null. */
  downLoss: number | null;
};

/**
 * Why a sample counts as bad (empty: good). Logged with each step.
 * LiveKit's own rating counts only while the camera is untouched (levels 0
 * and 1): it rates a publisher "poor" when layers it expects are switched
 * off, so from level 2 on it would keep the teacher stepped down on a fast
 * network (Dec 9 throttle test). The browser's loss and RTT still count.
 */
export function badReasons(s: NetSample, level: NetLevel = 0, settling = false): string[] {
  const why: string[] = [];
  if (s.lkQuality === 'poor' && level < 2 && !settling) why.push('lk-poor');
  if (s.camBandwidthLimited && !settling) why.push('cam-bw');
  if (s.upLoss != null && s.upLoss >= NET_LOSS_BAD) why.push(`up-loss ${s.upLoss.toFixed(2)}`);
  if (s.downLoss != null && s.downLoss >= NET_LOSS_BAD) why.push(`down-loss ${s.downLoss.toFixed(2)}`);
  if (s.rttMs != null && s.rttMs >= NET_RTT_BAD_MS) why.push(`rtt ${Math.round(s.rttMs)}`);
  return why;
}

export function sampleBad(s: NetSample, level: NetLevel = 0, settling = false): boolean {
  return badReasons(s, level, settling).length > 0;
}

/** Inside the settle time after the last step up? */
export function settling(st: NetState, at: number): boolean {
  return st.lastUpAt != null && at - st.lastUpAt < NET_SETTLE_MS;
}

export type NetState = {
  level: NetLevel;
  connectedAt: number | null;
  badSince: number | null;
  goodSince: number | null;
  upWaitMs: number;
  lastUpAt: number | null;
};

export function initialNetState(level: NetLevel = 0): NetState {
  return { level, connectedAt: null, badSince: null, goodSince: null, upWaitMs: NET_STEP_UP_MS, lastUpAt: null };
}

/** One sample in, the next state out. Never skips a level. */
export function stepNet(st: NetState, s: NetSample): NetState {
  if (!s.connected) {
    // Our own drop is handled by the rejoin; keep the level, restart the clocks.
    return { ...st, connectedAt: null, badSince: null, goodSince: null };
  }
  const connectedAt = st.connectedAt ?? s.at;
  if (s.at - connectedAt < NET_WARMUP_MS) return { ...st, connectedAt, badSince: null, goodSince: null };

  if (sampleBad(s, st.level, settling(st, s.at))) {
    const badSince = st.badSince ?? s.at;
    if (st.level < NET_MAX_LEVEL && s.at - badSince >= NET_STEP_DOWN_MS) {
      const relapse = st.lastUpAt != null && s.at - st.lastUpAt < NET_RELAPSE_MS;
      return {
        ...st,
        connectedAt,
        level: (st.level + 1) as NetLevel,
        // The next step down needs its own full stretch of bad samples.
        badSince: s.at,
        goodSince: null,
        upWaitMs: relapse ? Math.min(NET_STEP_UP_MAX_MS, st.upWaitMs * 2) : st.upWaitMs,
      };
    }
    return { ...st, connectedAt, badSince, goodSince: null };
  }

  const goodSince = st.goodSince ?? s.at;
  if (st.level > 0 && s.at - goodSince >= st.upWaitMs) {
    return { ...st, connectedAt, level: (st.level - 1) as NetLevel, badSince: null, goodSince: s.at, lastUpAt: s.at };
  }
  return { ...st, connectedAt, badSince: null, goodSince };
}

/** What each level does, for the code that applies it. */
export function netActions(level: NetLevel): { studentVideosOff: boolean; cameraLowOnly: boolean; cameraPaused: boolean } {
  return { studentVideosOff: level >= 1, cameraLowOnly: level >= 2, cameraPaused: level >= 3 };
}

/** The teacher's notice while stepped down; null at level 0. */
export function netNotice(level: NetLevel): string | null {
  switch (level) {
    case 1:
      return 'Your internet is slow. Student videos are paused so your class keeps going.';
    case 2:
      return 'Your internet is slow. Student videos are paused and your camera is sent at low quality. Voice, board and screen share continue.';
    case 3:
      return 'Your internet is very slow. Student videos and your camera are paused. Voice, board and screen share continue.';
    default:
      return null;
  }
}

export const NET_RECOVERED_NOTICE = 'Your internet is better. Video is back to normal.';
