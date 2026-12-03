/**
 * Share toolbar closed during a share (Dec 3, #103): a system notification
 * the teacher can click to get back to the class tab, where the toolbar
 * comes back (next click there, or Chrome's automatic picture-in-picture
 * when they switch away). Permission is asked once, the first time the
 * teacher shares.
 */
const ASKED_KEY = 'egurukul.notifyAsked';
export const TOOLBAR_CLOSED_TAG = 'egurukul-share-toolbar';
export const TOOLBAR_CLOSED_TITLE = 'Share toolbar closed';
export const TOOLBAR_CLOSED_BODY = 'Click to bring it back. Your share is still on.';
export const TOOLBAR_CLOSED_INPAGE =
  'Share toolbar closed. Your share is still on. Click anywhere on this page, or switch back to the shared tab or window, to bring it back.';

type NotificationCtor = typeof Notification | undefined;
function api(): NotificationCtor {
  return typeof window !== 'undefined' && 'Notification' in window ? window.Notification : undefined;
}

export function notificationsGranted(): boolean {
  return api()?.permission === 'granted';
}

/** Ask once (first share). Never throws. */
export function askNotifyPermissionOnce(): void {
  const N = api();
  if (!N || N.permission !== 'default') return;
  try {
    if (window.localStorage.getItem(ASKED_KEY)) return;
    window.localStorage.setItem(ASKED_KEY, '1');
  } catch {
    /* storage blocked: ask anyway, once per page */
  }
  try {
    void N.requestPermission().catch(() => undefined);
  } catch {
    /* ignore */
  }
}

/** Show the notification; returns a function that closes it (or null if not shown). */
export function showToolbarClosedNotice(onClick: () => void): (() => void) | null {
  const N = api();
  if (!N || N.permission !== 'granted') return null;
  try {
    const n = new N(TOOLBAR_CLOSED_TITLE, { body: TOOLBAR_CLOSED_BODY, tag: TOOLBAR_CLOSED_TAG, requireInteraction: true });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        /* ignore */
      }
      n.close();
      onClick();
    };
    return () => {
      try {
        n.close();
      } catch {
        /* ignore */
      }
    };
  } catch {
    return null;
  }
}
