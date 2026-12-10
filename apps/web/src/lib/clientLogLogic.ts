/**
 * Part J (Dec 9): per-person connection logs, kept 5 days, read by full
 * admins only. Pure rules shared by the browser (lib/clientLog) and the
 * server (POST /api/rooms/[code]/client-log).
 *
 * Privacy (students are mostly minors): only technical facts about the
 * connection and the device. No chat, no audio or video, no names, no page
 * text, no IP addresses, no device IDs or labels. Students are stored by
 * their Student row (school ID shown to admins), never by name.
 */

/** Every event kind a client may send. Anything else is dropped. */
export const CLIENT_LOG_KINDS = [
  'device', // once per page: browser, OS, phone or not, cores, memory, screen
  'net', // network type and speed (Network Information API), online
  'online', // browser went online / offline
  'perm', // camera / microphone permission state
  'conn', // LiveKit connection state
  'disc', // disconnected, with LiveKit's reason
  'reconn', // signal / media reconnecting and reconnected
  'quality', // own connection quality (excellent / good / poor / lost)
  'media', // mic / camera / screen: intent (on/off) and outcome (ok / error name)
  'gum', // camera or microphone could not be opened (error name)
  'connfail', // a connect attempt failed (error name, count)
  'retry', // a rejoin started (attempt, failures)
  'cantconnect', // student retry cap reached (Part H)
  'netlevel', // teacher slow-network level change (Part G4)
  'hidden', // page hidden / visible
  'resume', // resume guard: session size (m-lines, KB of descriptions) when it turns big, and at a big drop
  'dropped', // events dropped by the client-side cap
] as const;
export type ClientLogKind = (typeof CLIENT_LOG_KINDS)[number];

export type ClientLogValue = string | number | boolean;
export type ClientLogData = Record<string, ClientLogValue>;
export interface ClientLogEvent {
  /** Client time, ms since epoch. */
  t: number;
  k: ClientLogKind;
  d?: ClientLogData;
}

export const CLIENT_LOG_MAX_BATCH = 40;
export const CLIENT_LOG_MAX_KEYS = 10;
export const CLIENT_LOG_MAX_STR = 60;
/** Client: send every 20 s, or sooner when this many are queued. */
export const CLIENT_LOG_FLUSH_MS = 20_000;
export const CLIENT_LOG_FLUSH_AT = 25;
/** Client cap: at most this many events per 10 minutes; the rest are counted. */
export const CLIENT_LOG_CLIENT_CAP = 200;
export const CLIENT_LOG_CAP_WINDOW_MS = 10 * 60_000;
/** Server cap per person: requests per minute. */
export const CLIENT_LOG_POSTS_PER_MIN = 12;
/** Client clock may be off: event times are clamped to the server's ±10 min. */
export const CLIENT_LOG_CLOCK_SKEW_MS = 10 * 60_000;

const KEY_RE = /^[a-zA-Z][a-zA-Z0-9]{0,15}$/;
/** Error names, enum values, browser and OS names: no free text. */
const STR_RE = /^[A-Za-z0-9 ._:/()+-]*$/;

export function isClientLogKind(k: unknown): k is ClientLogKind {
  return typeof k === 'string' && (CLIENT_LOG_KINDS as readonly string[]).includes(k);
}

/** Keep only short, safe, flat values. */
export function sanitizeClientLogData(d: unknown): ClientLogData | undefined {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return undefined;
  const out: ClientLogData = {};
  let n = 0;
  for (const [key, v] of Object.entries(d as Record<string, unknown>)) {
    if (n >= CLIENT_LOG_MAX_KEYS) break;
    if (!KEY_RE.test(key)) continue;
    if (typeof v === 'boolean') out[key] = v;
    else if (typeof v === 'number' && Number.isFinite(v)) out[key] = Math.round(v * 1000) / 1000;
    else if (typeof v === 'string') {
      const s = v.slice(0, CLIENT_LOG_MAX_STR);
      if (!STR_RE.test(s)) continue;
      out[key] = s;
    } else continue;
    n += 1;
  }
  return n ? out : undefined;
}

/** Server side: validate a posted batch; bad events are dropped, not fatal. */
export function parseClientLogBatch(body: unknown, nowMs: number): ClientLogEvent[] {
  const list = (body as { e?: unknown } | null)?.e;
  if (!Array.isArray(list)) return [];
  const out: ClientLogEvent[] = [];
  for (const raw of list.slice(0, CLIENT_LOG_MAX_BATCH)) {
    if (!raw || typeof raw !== 'object') continue;
    const { t, k, d } = raw as { t?: unknown; k?: unknown; d?: unknown };
    if (!isClientLogKind(k)) continue;
    let at = typeof t === 'number' && Number.isFinite(t) ? t : nowMs;
    if (Math.abs(at - nowMs) > CLIENT_LOG_CLOCK_SKEW_MS) at = nowMs;
    const data = sanitizeClientLogData(d);
    out.push(data ? { t: at, k, d: data } : { t: at, k });
  }
  return out;
}

/** Browser / OS from the user agent, coarse (no version beyond major). */
export function describeUserAgent(ua: string): { browser: string; os: string; mobile: boolean } {
  const m = (re: RegExp) => ua.match(re);
  let browser = 'Other';
  let v: RegExpMatchArray | null;
  if ((v = m(/EdgA?\/(\d+)/))) browser = `Edge ${v[1]}`;
  else if ((v = m(/SamsungBrowser\/(\d+)/))) browser = `Samsung ${v[1]}`;
  else if ((v = m(/OPR\/(\d+)/))) browser = `Opera ${v[1]}`;
  else if ((v = m(/FxiOS\/(\d+)/)) || (v = m(/Firefox\/(\d+)/))) browser = `Firefox ${v[1]}`;
  else if ((v = m(/CriOS\/(\d+)/)) || (v = m(/Chrome\/(\d+)/))) browser = `Chrome ${v[1]}`;
  else if ((v = m(/Version\/(\d+)[.\d]* .*Safari/))) browser = `Safari ${v[1]}`;
  let os = 'Other';
  if (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua))) os = 'iOS';
  else if ((v = m(/Android (\d+)/))) os = `Android ${v[1]}`;
  else if (/Windows/.test(ua)) os = 'Windows';
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Mac OS X/.test(ua)) os = 'macOS';
  else if (/Linux/.test(ua)) os = 'Linux';
  return { browser, os, mobile: /Mobi|Android|iPhone|iPad/.test(ua) };
}

export function clientLogRetentionDays(env: Record<string, string | undefined> = process.env): number {
  const raw = env.CLIENT_LOG_RETENTION_DAYS?.trim();
  const n = Number(raw);
  return raw && Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 5;
}

// ---------------------------------------------------------------- admin view (J2)

type D = Record<string, unknown> | null | undefined;
const str = (v: unknown) => (v == null ? '' : String(v));

/** Events an admin should notice first (shown in amber, counted per person). */
export function isClientLogProblem(kind: string, d: D): boolean {
  switch (kind) {
    case 'connfail':
    case 'cantconnect':
    case 'gum':
    case 'dropped':
      return true;
    case 'disc':
      return !['CLIENT_INITIATED', 'none', 'ROOM_DELETED'].includes(str(d?.reason));
    case 'media':
      return d?.phase === 'fail';
    case 'quality':
      return d?.q === 'poor' || d?.q === 'lost';
    case 'perm':
      return d?.state === 'denied';
    case 'online':
      return d?.on === false;
    case 'reconn':
      return d?.phase === 'media' || d?.phase === 'signal' || (d?.phase === 'ice' && (d?.pub === 'failed' || d?.sub === 'failed'));
    case 'netlevel':
      return Number(d?.to) > Number(d?.from);
    case 'resume':
      return d?.phase === 'rejoin';
    default:
      return false;
  }
}

/** One plain-English line per event for the admin timeline. */
export function describeClientLog(kind: string, d: D): string {
  switch (kind) {
    case 'device':
      return `${str(d?.browser)} on ${str(d?.os)}${d?.mobile ? ' (phone/tablet)' : ''}, ${str(d?.cores)} cores, ${Number(d?.mem) > 0 ? `${str(d?.mem)} GB` : 'memory unknown'}, screen ${str(d?.sw)}×${str(d?.sh)}`;
    case 'net':
      if (d?.api === false) return `Network: ${d?.online ? 'online' : 'offline'} (type not reported by this browser)`;
      return `Network: ${str(d?.type) || 'type unknown'}, ${str(d?.eff) || '?'}, ~${str(d?.down)} Mbit/s, RTT ~${str(d?.rtt)} ms${d?.save ? ', data saver on' : ''}`;
    case 'online':
      return d?.on ? 'Device back online' : 'Device went offline';
    case 'perm':
      return `${d?.dev === 'microphone' ? 'Microphone' : 'Camera'} permission: ${str(d?.state)}`;
    case 'conn':
      return `Connection: ${str(d?.state)}`;
    case 'disc':
      return `Disconnected (${str(d?.reason)})`;
    case 'reconn':
      if (d?.phase === 'ice') return `ICE: send ${str(d?.pub)}, receive ${str(d?.sub)}`;
      if (d?.phase === 'done') return 'Reconnected';
      return `Reconnecting (${str(d?.phase)})`;
    case 'quality':
      return `Connection quality: ${str(d?.q)}`;
    case 'media': {
      if (d?.phase === 'want') {
        const parts = (['mic', 'cam', 'screen'] as const)
          .filter((k) => d && k in d)
          .map((k) => `${k === 'cam' ? 'camera' : k === 'mic' ? 'mic' : 'screen share'} ${d?.[k] ? 'on' : 'off'}`);
        return `Asked for ${parts.join(', ')}`;
      }
      if (d?.phase === 'got') {
        const how: Record<string, string> = { publish: 'started', unpublish: 'stopped', mute: 'muted', unmute: 'unmuted' };
        return `${str(d?.dev)} ${how[str(d?.how)] ?? str(d?.how)}`;
      }
      if (d?.phase === 'fail') return `${str(d?.dev)} failed at ${str(d?.step)}: ${str(d?.err)}`;
      return `${str(d?.dev)} ${d?.on ? 'on' : 'off'}: ${d?.ok ? 'ok' : str(d?.err)}`;
    }
    case 'gum':
      return `Could not open camera or microphone: ${str(d?.err)}`;
    case 'connfail':
      return `Connect failed (${str(d?.err)}), ${str(d?.n)} in a row`;
    case 'retry':
      return `Rejoining: attempt ${Number(d?.attempt) + 1}, waited ${Math.round(Number(d?.wait) / 100) / 10} s${d?.online === false ? ', device offline' : ''}`;
    case 'cantconnect':
      return `Stopped retrying after ${str(d?.n)} failed connects ("can't connect" screen shown)`;
    case 'netlevel':
      return `Slow-network level ${str(d?.from)} → ${str(d?.to)}${
        d && 'up' in d ? ` (camera ${['normal', 'low', 'paused'][Number(d.up)] ?? str(d.up)}, student videos ${Number(d.down) ? 'paused' : 'on'})` : ''
      }${d?.why ? `: ${str(d?.why)}` : ''}`;
    case 'resume':
      return d?.phase === 'rejoin'
        ? `Dropped with a session too big to resume (${str(d?.mlines)} tracks, ${str(d?.kb)} KB): rejoining fresh`
        : `Session too big to resume (${str(d?.mlines)} tracks, ${str(d?.kb)} KB): the next drop will rejoin`;
    case 'hidden':
      return d?.on ? 'Class page hidden (other tab or app)' : 'Class page visible again';
    case 'dropped':
      return `${str(d?.n)} events not logged (too many in 10 minutes)`;
    default:
      return kind;
  }
}
