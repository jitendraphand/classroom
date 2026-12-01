/**
 * Mic / camera block reports (Dec 1): when the browser blocks the microphone
 * or camera, the classroom sends one anonymous line (no name, id or class),
 * and the server keeps daily counts per kind of device so admins can see the
 * pattern (Settings → Microphone and camera problems).
 */
import { detectPermissionBrowser, isInAppBrowser } from './permissions';

export type MediaBlockReport = {
  media: 'camera' | 'microphone';
  /** The issue kind shown to the user (denied, needs-gesture, in-use, not-found, …). */
  kind: string;
  /** DOMException name, e.g. NotAllowedError, NotReadableError. */
  errName: string;
  /** Permissions API state before the attempt: granted / denied / prompt / unknown. */
  permState: string;
};

export function osOf(ua: string, maxTouchPoints = 0): string {
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPod/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1)) return 'iPad';
  if (/CrOS/i.test(ua)) return 'ChromeOS';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Other';
}

export function browserOf(ua: string, maxTouchPoints = 0): string {
  if (isInAppBrowser(ua)) {
    if (/FBAN|FBAV|FB_IAB/i.test(ua)) return 'Facebook app';
    if (/Instagram/i.test(ua)) return 'Instagram app';
    if (/; wv\)/.test(ua)) return 'Android app WebView';
    return 'App browser';
  }
  if (/SamsungBrowser/i.test(ua)) return 'Samsung Internet';
  if (/EdgA?\//i.test(ua)) return 'Edge';
  if (/CriOS|Chrome|Chromium/i.test(ua)) return 'Chrome';
  if (/FxiOS|Firefox/i.test(ua)) return 'Firefox';
  if (/Safari/i.test(ua)) return 'Safari';
  return detectPermissionBrowser(ua, maxTouchPoints);
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[^A-Za-z0-9 _.-]/g, '').slice(0, max) : '');

/** Validated report, or null. Only these short labels are kept. */
export function sanitizeMediaBlock(body: unknown): MediaBlockReport | null {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.media !== 'camera' && b.media !== 'microphone') return null;
  return { media: b.media, kind: clean(b.kind, 24) || 'unknown', errName: clean(b.errName, 40) || 'none', permState: clean(b.permState, 12) || 'unknown' };
}

/** Hash field for the daily counts. */
export function mediaBlockField(r: MediaBlockReport, ua: string): string {
  return [r.media, r.kind, browserOf(ua), osOf(ua), r.errName, r.permState].join('|');
}

export type MediaBlockRow = { media: string; kind: string; browser: string; os: string; errName: string; permState: string; count: number };

export function parseMediaBlockFields(hashes: Array<Record<string, string>>): MediaBlockRow[] {
  const sum = new Map<string, number>();
  for (const h of hashes) for (const [k, v] of Object.entries(h ?? {})) sum.set(k, (sum.get(k) ?? 0) + (Number(v) || 0));
  return [...sum.entries()]
    .map(([k, count]) => {
      const [media = '', kind = '', browser = '', os = '', errName = '', permState = ''] = k.split('|');
      return { media, kind, browser, os, errName, permState, count };
    })
    .sort((a, b) => b.count - a.count);
}
