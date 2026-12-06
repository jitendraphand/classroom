/**
 * When may a hidden page open the camera or microphone? (Dec 6, #113)
 *
 * iPhone / iPad Safari rejects getUserMedia while the page is in the
 * background, so those wait until the page is visible again. Computers do
 * not: during a tab or window share the class tab is hidden while the teacher
 * uses the always-on-top share toolbar, and the camera / mic they switch on
 * there must start at once (it used to wait until they came back to the tab).
 */
import { phoneLikeDevice } from './micWarm';

export function mustWaitForVisible(env: { hidden: boolean; ua: string; maxTouchPoints?: number }): boolean {
  return env.hidden && phoneLikeDevice(env.ua, env.maxTouchPoints ?? 0);
}

/** Browser form of mustWaitForVisible. */
export function waitForVisibleNow(): boolean {
  if (typeof document === 'undefined' || typeof navigator === 'undefined') return false;
  return mustWaitForVisible({
    hidden: document.visibilityState === 'hidden',
    ua: navigator.userAgent || '',
    maxTouchPoints: navigator.maxTouchPoints || 0,
  });
}

/**
 * Share needs the always-on-top toolbar (Document Picture-in-Picture: Chrome
 * and Edge on computers). Elsewhere (Safari, Firefox) tab / window / screen
 * sharing is blocked with this message; the whiteboard still works.
 */
export const SHARE_NEEDS_PIP =
  'Sharing a tab, window or screen needs Chrome or Edge on a computer, so the share toolbar can stay on top. Use the whiteboard here, or open the class in Chrome or Edge to share.';
