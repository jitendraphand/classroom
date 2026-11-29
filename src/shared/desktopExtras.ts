/**
 * Desktop-only extras (Nov 29), pure parts unit-tested on Linux:
 * a second monitor for the class window while sharing, the taskbar badge,
 * and the "class starting soon" reminder.
 */

export type Rect = { x: number; y: number; width: number; height: number };
export type DisplayLike = { id: number | string; workArea: Rect };

/**
 * While one monitor is shared, the class window (roster, chat) can stay open
 * on another monitor instead of being minimised. Picks the largest monitor
 * that is not the shared one; null with a single monitor (or unknown share).
 */
export function otherDisplay<T extends DisplayLike>(displays: readonly T[], sharedId: string | null): T | null {
  if (!sharedId || displays.length < 2) return null;
  const others = displays.filter((d) => String(d.id) !== String(sharedId));
  if (!others.length || others.length === displays.length) return null;
  return [...others].sort((a, b) => b.workArea.width * b.workArea.height - a.workArea.width * a.workArea.height)[0]!;
}

/**
 * Taskbar overlay badge: a filled red dot with a white ring, as raw BGRA
 * pixels (nativeImage.createFromBitmap). `size` is in pixels (16 at 100 %).
 */
export function badgeBitmap(size = 16): Uint8Array {
  const px = new Uint8Array(size * size * 4);
  const c = (size - 1) / 2;
  const r = size / 2 - 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      const i = (y * size + x) * 4;
      if (d > r) continue; // transparent
      const ring = d > r - 1.6;
      px[i] = ring ? 255 : 38; // B
      px[i + 1] = ring ? 255 : 38; // G
      px[i + 2] = ring ? 255 : 220; // R
      px[i + 3] = 255;
    }
  }
  return px;
}

/** Taskbar tooltip for the badge: "2 raised hands, 1 new message". */
export function attentionText(hud: { hands: number; unread: number; focusAlerts: number }): string {
  const bits: string[] = [];
  if (hud.hands > 0) bits.push(`${hud.hands} raised ${hud.hands === 1 ? 'hand' : 'hands'}`);
  if (hud.unread > 0) bits.push(`${hud.unread} new ${hud.unread === 1 ? 'message' : 'messages'}`);
  if (hud.focusAlerts > 0) bits.push(`${hud.focusAlerts} left fullscreen`);
  return bits.join(', ');
}

/** Minutes before a timetabled class when the reminder pops up. */
export const REMINDER_MINUTES = 5;

/**
 * Classes of mine that start within REMINDER_MINUTES and were not announced
 * yet (`seen` holds the keys already announced).
 */
export function dueReminders<T extends { key: string; mine: boolean; scheduledStart: string | null; live?: boolean }>(
  classes: readonly T[],
  now: number,
  seen: ReadonlySet<string>,
  minutes = REMINDER_MINUTES
): T[] {
  return classes.filter((c) => {
    if (!c.mine || c.live || !c.scheduledStart || seen.has(c.key)) return false;
    const at = Date.parse(c.scheduledStart);
    if (!Number.isFinite(at)) return false;
    const ahead = at - now;
    return ahead > 0 && ahead <= minutes * 60_000;
  });
}
