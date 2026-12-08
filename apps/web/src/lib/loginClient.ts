/**
 * Staff login page helpers (Dec 8, "login fails on one particular device").
 * Pure, unit-tested (tests/dec8login.test.ts).
 */

/** Message for a failed POST /api/auth/login. */
export function loginErrorMessage(r: { status: number; data: { error?: string; attemptsLeft?: number } }): string {
  if (r.status === 401) {
    const left = r.data.attemptsLeft;
    const base =
      'Wrong email or password. Passwords are case-sensitive. If your browser filled in the password, it may be an old one: type it yourself.';
    if (typeof left === 'number' && left <= 3) {
      return left === 0
        ? `${base} Too many attempts: wait 15 minutes, or ask the school administrator to reset your password.`
        : `${base} ${left} attempt${left === 1 ? '' : 's'} left before sign-in is paused for 15 minutes.`;
    }
    return base;
  }
  if (r.status === 429 || r.status === 403 || r.status === 400) return r.data.error || 'Could not sign in.';
  if (r.status >= 500) return 'The server had a problem signing you in. Try again in a minute.';
  return r.data.error || 'Could not sign in.';
}

export const NETWORK_ERROR =
  'Could not reach the server. Check the internet connection on this device and try again.';

export const COOKIES_BLOCKED =
  'This browser did not keep the sign-in. Turn off private / incognito browsing and allow cookies for this site, or open the link in Chrome or Safari.';

/**
 * In-app browsers (links opened inside WhatsApp, Instagram, Facebook, Gmail,
 * LinkedIn…) keep their own cookies and often drop them, block camera and
 * microphone, or lose the class when switching apps. Returns the app name.
 */
export function inAppBrowserName(ua: string): string | null {
  if (/WhatsApp/i.test(ua)) return 'WhatsApp';
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) return 'Facebook';
  if (/LinkedInApp/i.test(ua)) return 'LinkedIn';
  if (/Snapchat/i.test(ua)) return 'Snapchat';
  if (/\bLine\//i.test(ua)) return 'LINE';
  if (/GSA\//i.test(ua) && /iPhone|iPad/i.test(ua)) return 'the Google app';
  // Android WebView (Gmail and most other apps): "; wv)" in the UA.
  if (/Android/i.test(ua) && /;\s*wv\)/i.test(ua)) return 'an app';
  return null;
}

/** Browsers too old to run the classroom (no WebRTC / modern JS). */
export function oldBrowserReason(ua: string): string | null {
  const ios = /OS (\d+)_\d+(?:_\d+)? like Mac OS X/i.exec(ua);
  if (ios && Number(ios[1]) < 15) return `This iPhone/iPad runs iOS ${ios[1]}. The classroom needs iOS 15 or newer: update the device in Settings.`;
  const chrome = /Chrome\/(\d+)/.exec(ua);
  if (chrome && !/Edg\//.test(ua) && Number(chrome[1]) < 100) return `This Chrome is version ${chrome[1]}. Update Chrome (Play Store / Settings → About Chrome) and try again.`;
  if (/MSIE |Trident\//.test(ua)) return 'Internet Explorer cannot run the classroom. Use Chrome or Edge.';
  return null;
}
