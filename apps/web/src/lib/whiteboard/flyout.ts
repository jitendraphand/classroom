/**
 * Grouped toolbar with a second row/column of options ("flyout").
 * Hover a group (mouse) → its options open after a short delay; moving away
 * closes them after a grace period (no flicker). Tap / click toggles and pins
 * (touch-friendly). Pure reducer + timing constants; the React hook lives in
 * FlyoutBar.tsx (web + Windows whiteboard) and the Windows share tools window.
 */
export type FlyoutState = { open: string | null; pinned: boolean };
export type FlyoutEvent =
  | { t: 'enter'; g: string }
  | { t: 'leave' }
  | { t: 'tap'; g: string; touch: boolean }
  | { t: 'pick'; touch: boolean }
  | { t: 'close' };

export const FLYOUT_CLOSED: FlyoutState = { open: null, pinned: false };
/** Hover delay before a group opens (switching between groups is instant). */
export const HOVER_OPEN_MS = 120;
/** Grace period after the pointer leaves the bar + flyout. */
export const HOVER_CLOSE_MS = 350;

export function flyoutReduce(s: FlyoutState, e: FlyoutEvent): FlyoutState {
  switch (e.t) {
    case 'enter':
      if (s.open === e.g) return s;
      // Hovering another group while one is pinned switches to it (unpinned).
      return { open: e.g, pinned: false };
    case 'leave':
      return s.pinned ? s : FLYOUT_CLOSED;
    case 'tap':
      if (s.open !== e.g) return { open: e.g, pinned: true };
      // Mouse: the hover already opened it, so the click pins it; a second click closes.
      if (!e.touch && !s.pinned) return { open: e.g, pinned: true };
      return FLYOUT_CLOSED;
    case 'pick':
      return e.touch ? FLYOUT_CLOSED : s;
    case 'close':
      return FLYOUT_CLOSED;
  }
}

/** Open delay for a hover: instant when another group is already open. */
export function hoverOpenDelay(s: FlyoutState): number {
  return s.open ? 0 : HOVER_OPEN_MS;
}

type Box = { x: number; y: number; w: number; h: number };

/**
 * Where the open options go so they stay on screen (pure, unit-tested).
 * `along` = offset from the bar's start (top of a vertical bar, left of a
 * horizontal one), wanted level with the group button but pulled back so the
 * whole menu fits; `maxAlong` / `maxAcross` cap its size (it scrolls inside
 * when even that does not fit, e.g. a phone in landscape).
 */
export function fitFlyout(o: {
  vertical: boolean;
  side: 'after' | 'before';
  want: number;
  root: Box;
  fly: { w: number; h: number };
  viewport: { w: number; h: number };
  margin?: number;
}): { along: number; maxAlong: number; maxAcross: number } {
  const m = o.margin ?? 4;
  const start = o.vertical ? o.root.y : o.root.x;
  const span = o.vertical ? o.viewport.h : o.viewport.w;
  const size = o.vertical ? o.fly.h : o.fly.w;
  const maxAlong = Math.max(80, span - 2 * m);
  const shown = Math.min(size, maxAlong);
  // In page coordinates: no earlier than the margin, no later than span - size.
  const abs = Math.min(Math.max(start + o.want, m), span - m - shown);
  const along = Math.round(abs - start);
  // Room beside the bar for the menu's other dimension.
  const across = o.vertical
    ? o.side === 'after'
      ? o.viewport.w - (o.root.x + o.root.w) - 6 - m
      : o.root.x - 6 - m
    : o.side === 'after'
      ? o.viewport.h - (o.root.y + o.root.h) - 6 - m
      : o.root.y - 6 - m;
  return { along, maxAlong: Math.round(maxAlong), maxAcross: Math.round(Math.max(80, across)) };
}
