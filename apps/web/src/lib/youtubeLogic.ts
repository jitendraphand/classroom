/**
 * YouTube "watch together" (Dec 6): pure rules, unit-tested (tests/dec6p9.test.ts).
 *
 * The teacher pastes a link; every student's device plays the same video in
 * an embedded YouTube player that follows the teacher's play / pause / seek.
 * Nothing goes through our media server: each device streams from YouTube.
 *
 * The server keeps one small state per class: the video, playing or paused,
 * and the position at a server moment. Clients never compare clocks: the
 * server sends the position as of the moment it answers (`pos`), and each
 * device counts on from the moment it received it.
 */

export const YT_TOPIC = 'yt';

/** A YouTube video id: 11 characters of [A-Za-z0-9_-]. */
const ID_RE = /^[A-Za-z0-9_-]{11}$/;

const YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'youtu.be',
]);

/** "1h2m3s", "90s", "90" → seconds; anything else → 0. */
export function parseStartTime(raw: string | null | undefined): number {
  if (!raw) return 0;
  const t = raw.trim();
  if (/^\d+$/.test(t)) return Math.min(Number(t), 24 * 3600);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t);
  if (!m || !(m[1] || m[2] || m[3])) return 0;
  return Math.min(Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0), 24 * 3600);
}

export type YtLink = { id: string; start: number };

/**
 * A YouTube link (watch, youtu.be, shorts, live, embed) → video id and start
 * time. A bare 11-character id is accepted too. Playlists and channels are not.
 */
export function parseYoutubeUrl(raw: string): YtLink | null {
  const s = (raw ?? '').trim();
  if (!s || s.length > 500) return null;
  if (ID_RE.test(s)) return { id: s, start: 0 };
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase();
  if (!YT_HOSTS.has(host)) return null;
  const start = parseStartTime(u.searchParams.get('t') ?? u.searchParams.get('start'));
  let id: string | null = null;
  const parts = u.pathname.split('/').filter(Boolean);
  if (host === 'youtu.be') id = parts[0] ?? null;
  else if (parts[0] === 'watch') id = u.searchParams.get('v');
  else if (parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'embed' || parts[0] === 'v') id = parts[1] ?? null;
  else if (!parts.length) id = u.searchParams.get('v');
  return id && ID_RE.test(id) ? { id, start } : null;
}

/** What the server keeps (Redis) for one class. */
export type YtState = {
  /** Video id. */
  id: string;
  /** Class session it belongs to (a new session starts without it). */
  session: string;
  playing: boolean;
  /** Position in seconds at `at`. */
  pos: number;
  /** Server ms of `pos`. */
  at: number;
  /** Playback speed (the teacher's). */
  rate: number;
  /** Bumped on every start, so a new video (or the same one again) reloads. */
  n: number;
  /**
   * Dec 14: just started, waiting for the teacher's player to play. Students
   * load the video paused at the start, so nobody runs ahead of the teacher
   * (before, the class was set playing before the teacher's player started).
   */
  cue?: boolean;
};

/** What a device gets: the state with `pos` as of the moment it was sent. */
export type YtView = { id: string; playing: boolean; pos: number; rate: number; n: number; cue?: boolean };

export const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
export const clampRate = (r: unknown) => (typeof r === 'number' && RATES.includes(r) ? r : 1);
export const clampPos = (p: unknown) => (typeof p === 'number' && Number.isFinite(p) ? Math.min(Math.max(p, 0), 24 * 3600) : 0);

export function ytViewAt(s: YtState | null, now: number): YtView | null {
  if (!s) return null;
  const pos = s.playing ? s.pos + (Math.max(0, now - s.at) / 1000) * s.rate : s.pos;
  const v: YtView = { id: s.id, playing: s.playing, pos: Math.round(clampPos(pos) * 100) / 100, rate: s.rate, n: s.n };
  if (s.cue && !s.playing) v.cue = true;
  return v;
}

export function decodeYtState(raw: string | null | undefined): YtState | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Partial<YtState>;
    if (typeof o.id !== 'string' || !ID_RE.test(o.id) || typeof o.session !== 'string') return null;
    return {
      id: o.id,
      session: o.session,
      playing: o.playing === true,
      pos: clampPos(o.pos),
      at: typeof o.at === 'number' ? o.at : 0,
      rate: clampRate(o.rate),
      n: typeof o.n === 'number' ? o.n : 1,
      ...(o.cue === true ? { cue: true } : {}),
    };
  } catch {
    return null;
  }
}

/** A `yt` data packet from the server. `v: null` = the video was closed. */
export type YtPacket = { t: 'yt'; v: YtView | null };

export function decodeYtPacket(raw: unknown): YtPacket | null {
  const o = raw as { t?: unknown; v?: unknown } | null;
  if (!o || o.t !== 'yt') return null;
  if (o.v === null) return { t: 'yt', v: null };
  const v = o.v as Partial<YtView> | undefined;
  if (!v || typeof v.id !== 'string' || !ID_RE.test(v.id)) return null;
  return {
    t: 'yt',
    v: {
      id: v.id,
      playing: v.playing === true,
      pos: clampPos(v.pos),
      rate: clampRate(v.rate),
      n: typeof v.n === 'number' ? v.n : 1,
      ...(v.cue === true ? { cue: true } : {}),
    },
  };
}

/** Where a device's player should be now: `view` received `ms` ago. */
export function expectedPos(view: YtView, msSince: number): number {
  return view.playing ? view.pos + (Math.max(0, msSince) / 1000) * view.rate : view.pos;
}

/**
 * Student player correction: seek when it is off by more than this (seconds).
 * Playing allows more slack (buffering, network); paused should show the
 * teacher's exact frame.
 */
export const DRIFT_PLAYING_S = 2;
export const DRIFT_PAUSED_S = 0.6;

export function needsSeek(view: YtView, current: number, msSince: number): boolean {
  const want = expectedPos(view, msSince);
  return Math.abs(current - want) > (view.playing ? DRIFT_PLAYING_S : DRIFT_PAUSED_S);
}

/** YouTube player error codes → what people read. */
export function ytErrorText(code: number, teacher: boolean): string {
  if (code === 101 || code === 150 || code === 152) {
    return teacher
      ? "The video's owner does not allow it to be played inside other sites. Pick another video."
      : 'This video cannot be played inside the class.';
  }
  if (code === 100) return 'This video was removed or is private.';
  if (code === 5) return 'This video cannot play on this device.';
  return 'This video could not be loaded.';
}

/** Embed address (privacy-enhanced domain). */
export const YT_EMBED_HOST = 'https://www.youtube-nocookie.com';

/** Redis key of the class's video (lib/youtubeServer; read by lib/micRuleStore). */
export const ytKey = (code: string) => `room:${code}:yt`;

/** Teacher: how long the player may buffer before the class is paused at that point (Dec 14). */
export const TEACHER_BUFFER_PAUSE_MS = 1000;
