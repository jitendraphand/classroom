/**
 * The teacher's "Start the class in full screen?" question (Dec 1), asked
 * once per class in this tab (Dec 14). Before, it came back after every
 * rejoin, because the class view mounts again; in the Dec 13 live test it
 * covered the stage again after each reconnect. The answer (either one) is
 * kept in sessionStorage for this class code; a new tab, or the same tab
 * after FULLSCREEN_ASK_KEEP_MS (a new class later that day), asks again.
 */
export const FULLSCREEN_ASK_KEEP_MS = 4 * 60 * 60 * 1000;

export const fullscreenAskKey = (code: string) => `egk-full-ask:${code.toUpperCase()}`;

/** Ask now? `raw` is the stored answer time (ms) or null. */
export function shouldAskFullscreen(raw: string | null | undefined, now: number): boolean {
  const at = Number(raw);
  if (!raw || !Number.isFinite(at)) return true;
  return now - at > FULLSCREEN_ASK_KEEP_MS || at > now + 60_000;
}

export function fullscreenAskedBefore(code: string): boolean {
  try {
    return !shouldAskFullscreen(sessionStorage.getItem(fullscreenAskKey(code)), Date.now());
  } catch {
    return false;
  }
}

export function rememberFullscreenAnswer(code: string): void {
  try {
    sessionStorage.setItem(fullscreenAskKey(code), String(Date.now()));
  } catch {
    /* storage blocked: ask again next time */
  }
}
