/**
 * Part J (Dec 9): browser side of the connection log (rules in
 * lib/clientLogLogic). One queue per page; events are sent every 20 s, when
 * 25 are waiting, and on page hide (sendBeacon). A cap of 200 events per
 * 10 minutes keeps a looping failure from flooding the server; the overflow
 * is reported as one "dropped" count. Never throws: logging must not break
 * the class.
 */
import {
  CLIENT_LOG_CAP_WINDOW_MS,
  CLIENT_LOG_CLIENT_CAP,
  CLIENT_LOG_FLUSH_AT,
  CLIENT_LOG_FLUSH_MS,
  CLIENT_LOG_MAX_BATCH,
  describeUserAgent,
  sanitizeClientLogData,
  type ClientLogEvent,
  type ClientLogKind,
} from './clientLogLogic';
import { roomApiUrl, studentAsHeaders } from './classroomClient';

/** Error class name only (NotAllowedError, ConnectionError…), never the message. */
export function errorName(e: unknown): string {
  if (e && typeof e === 'object' && 'name' in e && typeof (e as { name: unknown }).name === 'string') {
    return (e as { name: string }).name.slice(0, 40);
  }
  return 'Error';
}

let code: string | null = null;
let queue: ClientLogEvent[] = [];
let windowStart = 0;
let inWindow = 0;
let dropped = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let sending = false;
const cleanups: Array<() => void> = [];

/** Record one event. Safe to call before start (kept until the first flush) or on the server (no-op). */
export function clog(kind: ClientLogKind, data?: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  try {
    const now = Date.now();
    if (now - windowStart > CLIENT_LOG_CAP_WINDOW_MS) {
      if (dropped) queue.push({ t: now, k: 'dropped', d: { n: dropped } });
      windowStart = now;
      inWindow = 0;
      dropped = 0;
    }
    if (inWindow >= CLIENT_LOG_CLIENT_CAP) {
      dropped += 1;
      return;
    }
    inWindow += 1;
    const d = sanitizeClientLogData(data);
    queue.push(d ? { t: now, k: kind, d } : { t: now, k: kind });
    if (queue.length > 400) queue = queue.slice(-400);
    if (code && queue.length >= CLIENT_LOG_FLUSH_AT) void flush();
  } catch {
    /* never break the class */
  }
}

async function flush(beacon = false): Promise<void> {
  if (!code || !queue.length || (sending && !beacon)) return;
  const batch = queue.slice(0, CLIENT_LOG_MAX_BATCH);
  queue = queue.slice(batch.length);
  const body = JSON.stringify({ e: batch });
  const url = roomApiUrl(code, '/client-log');
  try {
    if (beacon && navigator.sendBeacon) {
      navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
      return;
    }
    sending = true;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(studentAsHeaders(code) as Record<string, string>) },
      body,
      keepalive: body.length < 60_000,
    });
    // Server busy or rate limited: put the batch back once (it is capped anyway).
    if (r.status === 429 || r.status >= 500) queue = batch.concat(queue).slice(-400);
  } catch {
    queue = batch.concat(queue).slice(-400);
  } finally {
    sending = false;
  }
}

type NetInfo = {
  type?: string;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
  addEventListener?: (t: string, f: () => void) => void;
  removeEventListener?: (t: string, f: () => void) => void;
};

function netSnapshot(): Record<string, unknown> {
  const c = (navigator as Navigator & { connection?: NetInfo }).connection;
  return {
    online: navigator.onLine,
    ...(c
      ? { type: c.type ?? '', eff: c.effectiveType ?? '', down: c.downlink ?? -1, rtt: c.rtt ?? -1, save: !!c.saveData }
      : { api: false }),
  };
}

/**
 * Start logging for this class page. Records the device once, the network
 * and permission state now and on every change, online/offline and page
 * visibility. Returns a stop function (flushes what is left).
 */
export function startClientLog(roomCode: string, role: 'teacher' | 'student'): () => void {
  if (typeof window === 'undefined') return () => {};
  if (code === roomCode.toUpperCase() && timer) return stopClientLog;
  stopClientLog();
  code = roomCode.toUpperCase();
  try {
    const ua = describeUserAgent(navigator.userAgent);
    const nav = navigator as Navigator & { deviceMemory?: number };
    clog('device', {
      role,
      browser: ua.browser,
      os: ua.os,
      mobile: ua.mobile,
      cores: nav.hardwareConcurrency ?? -1,
      mem: nav.deviceMemory ?? -1,
      sw: screen.width,
      sh: screen.height,
      dpr: window.devicePixelRatio,
    });
    clog('net', netSnapshot());

    const conn = (navigator as Navigator & { connection?: NetInfo }).connection;
    const onNet = () => clog('net', netSnapshot());
    conn?.addEventListener?.('change', onNet);
    cleanups.push(() => conn?.removeEventListener?.('change', onNet));

    const onOnline = () => clog('online', { on: true });
    const onOffline = () => clog('online', { on: false });
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    cleanups.push(() => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    });

    const onVis = () => {
      clog('hidden', { on: document.visibilityState === 'hidden' });
      if (document.visibilityState === 'hidden') void flush(true);
    };
    const onHide = () => void flush(true);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onHide);
    cleanups.push(() => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onHide);
    });

    for (const name of ['camera', 'microphone'] as const) {
      void navigator.permissions
        ?.query({ name: name as PermissionName })
        .then((st) => {
          clog('perm', { dev: name, state: st.state });
          const onChange = () => clog('perm', { dev: name, state: st.state });
          st.addEventListener?.('change', onChange);
          cleanups.push(() => st.removeEventListener?.('change', onChange));
        })
        .catch(() => clog('perm', { dev: name, state: 'unknown' }));
    }
  } catch {
    /* ignore */
  }
  timer = setInterval(() => void flush(), CLIENT_LOG_FLUSH_MS);
  return stopClientLog;
}

export function stopClientLog(): void {
  if (timer) clearInterval(timer);
  timer = null;
  while (cleanups.length) {
    try {
      cleanups.pop()?.();
    } catch {
      /* ignore */
    }
  }
  void flush(true);
}
