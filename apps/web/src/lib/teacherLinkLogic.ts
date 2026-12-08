/**
 * Teacher connection status for the admin "Ongoing classes" view (Dec 8).
 * Pure rules, unit-tested (tests/dec8presence.test.ts).
 *
 * Three signals, newest first:
 * - beat: the teacher's class tab reports every few seconds whether its media
 *   connection is up, reconnecting or deliberately left, and whether the page
 *   is hidden (phones/tablets suspend background pages).
 * - link: the LiveKit webhook records the moment the teacher's last connection
 *   joined or left (instant on a clean leave, ~15 s after a crash).
 * - sfu: the media server's participant list (only when there is no link
 *   record, e.g. webhooks not configured).
 *
 * The old card showed "Teacher away" the moment one SFU snapshot missed the
 * teacher, so a two-second reconnect read as away.
 */

/** 'closing': the tab is being closed or reloaded (pagehide); 'left': Leave pressed. */
export type BeatState = 'connected' | 'reconnecting' | 'left' | 'closing';
/** `ct`: the tab's own clock when it sent the beat (orders a tab's beats that race, e.g. hidden vs closing). */
export type TeacherBeat = { at: number; st: BeatState; hidden: boolean; mobile: boolean; ct?: number };
export type TeacherLink = { up: boolean; at: number };

export type TeacherStatus = 'connected' | 'background' | 'reconnecting' | 'away' | 'unknown';
export type TeacherStatusView = {
  status: TeacherStatus;
  /** ms epoch: when the teacher was last seen (reconnecting / away), else null. */
  since: number | null;
  /** now - since on the server's clock (so a skewed admin clock cannot show "-3s"). */
  ageMs: number | null;
};

/** The class tab beats this often (visible page). */
export const TEACHER_BEAT_MS = 2_000;
/** A beat older than this is stale. */
export const BEAT_FRESH_MS = 4_500;
/** After losing the teacher, show "Reconnecting" this long before "Away". */
export const RECONNECT_WINDOW_MS = 20_000;

export function teacherLinkStatus(input: {
  now: number;
  beat: TeacherBeat | null;
  link: TeacherLink | null;
  sfu: boolean | null;
}): TeacherStatusView {
  const v = rawStatus(input);
  return { ...v, ageMs: v.since ? Math.max(0, input.now - v.since) : null };
}

function rawStatus(input: {
  now: number;
  beat: TeacherBeat | null;
  link: TeacherLink | null;
  sfu: boolean | null;
}): Omit<TeacherStatusView, 'ageMs'> {
  const { now, beat, link, sfu } = input;
  const beatAge = beat ? now - beat.at : Infinity;

  if (beat && beat.st === 'left') {
    // Left on purpose (Leave button). A rejoin beats 'connected' again.
    const up = link ? link.up && link.at > beat.at : false;
    if (!up) return { status: 'away', since: beat.at };
  }
  if (beat && beat.st === 'closing') {
    // Tab closed or reloading: Reconnecting until it comes back (a new
    // connection joins after the close) or the window runs out.
    const back = link ? link.up && link.at > beat.at : false;
    if (!back) {
      return beatAge < RECONNECT_WINDOW_MS ? { status: 'reconnecting', since: beat.at } : { status: 'away', since: beat.at };
    }
    return { status: 'connected', since: null };
  }
  if (beat && beat.st !== 'left' && beatAge <= BEAT_FRESH_MS) {
    if (beat.st === 'reconnecting') return { status: 'reconnecting', since: beat.at };
    return { status: beat.hidden && beat.mobile ? 'background' : 'connected', since: null };
  }
  // A visible tab that stopped beating: its network is in trouble. (A hidden
  // desktop tab is throttled by the browser, so its silence means nothing.)
  if (beat && beat.st === 'connected' && !beat.hidden && beatAge <= RECONNECT_WINDOW_MS) {
    return { status: 'reconnecting', since: beat.at };
  }

  const up = link ? link.up : sfu;
  if (up === true) {
    return { status: beat && beat.hidden && beat.mobile && beat.st !== 'left' ? 'background' : 'connected', since: null };
  }
  if (up === null) return { status: 'unknown', since: null };

  const seen = Math.max(beat && beat.st !== 'left' ? beat.at : 0, link && !link.up ? link.at : 0) || null;
  if (seen && now - seen < RECONNECT_WINDOW_MS) return { status: 'reconnecting', since: seen };
  return { status: 'away', since: seen };
}

export function parseBeat(raw: string | null | undefined): TeacherBeat | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Partial<TeacherBeat>;
    if (typeof o.at !== 'number' || (o.st !== 'connected' && o.st !== 'reconnecting' && o.st !== 'left' && o.st !== 'closing')) return null;
    return { at: o.at, st: o.st, hidden: !!o.hidden, mobile: !!o.mobile, ...(typeof o.ct === 'number' ? { ct: o.ct } : {}) };
  } catch {
    return null;
  }
}

export function parseLink(raw: string | null | undefined): TeacherLink | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Partial<TeacherLink>;
    return typeof o.at === 'number' && typeof o.up === 'boolean' ? { up: o.up, at: o.at } : null;
  } catch {
    return null;
  }
}

/** Short label for the admin card. */
export function teacherStatusLabel(v: TeacherStatusView): string {
  const secs = v.ageMs != null ? Math.round(v.ageMs / 1000) : 0;
  switch (v.status) {
    case 'connected':
      return 'Teacher connected';
    case 'background':
      return 'Teacher app in background';
    case 'reconnecting':
      return `Teacher reconnecting · ${secs}s`;
    case 'away': {
      if (!v.since) return 'Teacher not connected';
      const d = new Date(v.since);
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return `Teacher away since ${hh}:${mm}`;
    }
    default:
      return 'Teacher status unknown';
  }
}

/* ---------------- Disconnect diagnostics (Dec 8, Part D) ---------------- */

/**
 * One time the teacher's class connection went down and came back, as the
 * teacher's tab reports it once it is back:
 * - reconnect: LiveKit recovered by itself (network blip);
 * - rejoin: the connection was lost and the page rejoined with a new token;
 * - reload: the tab was closed or reloaded and the class opened again.
 */
export type DropKind = 'reconnect' | 'rejoin' | 'reload';
export type TeacherDrop = {
  /** Server time the report arrived (ms). */
  at: number;
  kind: DropKind;
  /** How long the teacher was gone (ms). */
  downMs: number;
  /** LiveKit disconnect reason name, when known. */
  reason?: string;
  /** Tab was in the background when it dropped. */
  hidden?: boolean;
  /** Browser said it was offline when it dropped. */
  offline?: boolean;
  /** navigator.connection effectiveType / type (4g, wifi, …), when the browser tells. */
  net?: string;
  mobile?: boolean;
};

export const MAX_DROPS_KEPT = 20;

export function parseDrop(raw: string | null | undefined): TeacherDrop | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as TeacherDrop;
    return typeof d?.at === 'number' && typeof d.downMs === 'number' && typeof d.kind === 'string' ? d : null;
  } catch {
    return null;
  }
}

/** Plain words for one drop's likely cause. */
export function dropCause(d: Pick<TeacherDrop, 'kind' | 'reason' | 'hidden' | 'offline' | 'mobile'>): string {
  if (d.kind === 'reload') return 'Class tab closed or reloaded';
  if (d.offline) return 'Device lost internet';
  if (d.hidden && d.mobile) return 'App went to the background';
  if (d.reason === 'SIGNAL_CLOSE' || d.reason === 'CONNECTION_TIMEOUT' || d.reason === 'JOIN_FAILURE') return 'Weak or blocked network';
  if (d.reason === 'SERVER_SHUTDOWN' || d.reason === 'MIGRATION') return 'Media server restarted';
  if (d.hidden) return 'Tab in the background';
  return 'Network interruption';
}

function secs(ms: number) {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 90 ? `${s} s` : `${Math.round(s / 60)} min`;
}

/** One line for a drop: "10:42 · 12 s · Device lost internet · 4g". */
export function dropLine(d: TeacherDrop, fmtTime: (ms: number) => string): string {
  return [fmtTime(d.at), secs(d.downMs), dropCause(d), d.net, d.mobile ? 'phone/tablet' : null].filter(Boolean).join(' · ');
}

/** Card summary: null when the teacher never dropped. */
export function dropSummary(drops: TeacherDrop[]): { count: number; label: string } | null {
  if (!drops.length) return null;
  const n = drops.length;
  return { count: n, label: `${n} drop${n === 1 ? '' : 's'}` };
}

/**
 * Login (Part D): the teacher counts as "in class on another device" while the
 * class tab is connected, in the background or still reconnecting. Away /
 * unknown: nothing to warn about, sign in straight away.
 */
export function inClassElsewhere(v: TeacherStatusView): boolean {
  return v.status === 'connected' || v.status === 'background' || v.status === 'reconnecting';
}
