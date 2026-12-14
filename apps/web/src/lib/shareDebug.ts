/**
 * Share debugging on the teacher's own Chrome (Dec 3, #96: the shared tab or
 * window does not come to the front). Off unless the page is opened with
 * ?debugShare=1 (remembered for the tab) — then every step of starting a
 * share is logged to the console with a time stamp, for the teacher to copy.
 *
 * ?shareOrder=after (also remembered) opens the toolbar window after the
 * share picker instead of before it, to compare the two on real Chrome.
 */
const KEY = 'egurukul.debugShare';
const ORDER_KEY = 'egurukul.shareOrder';

function flag(param: string, key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const v = new URLSearchParams(window.location.search).get(param);
    if (v !== null) window.sessionStorage.setItem(key, v);
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function shareDebugOn(): boolean {
  return flag('debugShare', KEY) === '1';
}

/**
 * Toolbar window after the picker (default since the Dec 14 trial).
 *
 * Chrome brings the captured tab forward (setFocusBehavior
 * 'focus-captured-surface') only when the class tab still has focus when the
 * picker resolves. A Document PiP window opened before the picker takes focus,
 * so the shared tab stayed behind the class tab (trial 14 Dec, Chrome 157:
 * PiP before = class tab stays in front; PiP after = shared tab in front and
 * the PiP toolbar on top of it). ?shareOrder=before restores the old order.
 */
export function shareOrderAfter(): boolean {
  return flag('shareOrder', ORDER_KEY) !== 'before';
}

let t0 = 0;
export function shareLog(step: string, extra?: unknown): void {
  if (!shareDebugOn()) return;
  if (!t0 || step === 'click') t0 = performance.now();
  const ua = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  console.info(
    `[share +${Math.round(performance.now() - t0)}ms] ${step}`,
    { hasFocus: document.hasFocus(), visibility: document.visibilityState, activation: ua?.isActive ?? 'n/a' },
    extra ?? ''
  );
}

let watching = false;
/** Log this tab's focus / visibility changes while debugging. */
export function watchShareFocus(): void {
  if (watching || !shareDebugOn()) return;
  watching = true;
  window.addEventListener('focus', () => shareLog('class tab: focus'));
  window.addEventListener('blur', () => shareLog('class tab: blur'));
  document.addEventListener('visibilitychange', () => shareLog(`class tab: ${document.visibilityState}`));
}
