'use client';
/**
 * Grouped toolbar (inline styles: runs in the web app and the Windows app).
 * One compact column (or row) of group buttons; the active group's options
 * open in a second column/row next to it. Hover opens (short delay), leaving
 * closes (grace period), tap/click toggles and pins. Escape or a press
 * outside closes. See flyout.ts for the rules.
 */
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { FLYOUT_CLOSED, HOVER_CLOSE_MS, fitFlyout, flyoutReduce, hoverOpenDelay, type FlyoutEvent, type FlyoutState } from './flyout';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export function useFlyout() {
  const [state, dispatch] = useReducer(flyoutReduce, FLYOUT_CLOSED);
  const stateRef = useRef<FlyoutState>(state);
  stateRef.current = state;
  const openT = useRef<number | null>(null);
  const closeT = useRef<number | null>(null);
  const lastTouch = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const clear = () => {
    if (openT.current !== null) window.clearTimeout(openT.current);
    if (closeT.current !== null) window.clearTimeout(closeT.current);
    openT.current = closeT.current = null;
  };
  const send = useCallback((e: FlyoutEvent) => dispatch(e), []);
  useEffect(() => () => clear(), []);
  useEffect(() => {
    if (!state.open) return;
    const doc = rootRef.current?.ownerDocument ?? document;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && e.target instanceof Node && rootRef.current.contains(e.target)) return;
      dispatch({ t: 'close' });
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dispatch({ t: 'close' });
    };
    doc.addEventListener('pointerdown', onDown, true);
    doc.addEventListener('keydown', onKey);
    return () => {
      doc.removeEventListener('pointerdown', onDown, true);
      doc.removeEventListener('keydown', onKey);
    };
  }, [state.open]);

  const groupProps = (g: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      lastTouch.current = e.pointerType === 'touch' || e.pointerType === 'pen';
    },
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      clear();
      const delay = hoverOpenDelay(stateRef.current);
      if (delay === 0) dispatch({ t: 'enter', g });
      else openT.current = window.setTimeout(() => dispatch({ t: 'enter', g }), delay);
    },
    onPointerLeave: () => {
      if (openT.current !== null) window.clearTimeout(openT.current);
      openT.current = null;
    },
    onClick: () => {
      clear();
      dispatch({ t: 'tap', g, touch: lastTouch.current });
      lastTouch.current = false;
    },
    'aria-expanded': state.open === g,
    'data-flyout-group': g,
  });
  const rootProps = {
    ref: rootRef,
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      if (closeT.current !== null) window.clearTimeout(closeT.current);
      closeT.current = null;
    },
    onPointerLeave: (e: React.PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      if (openT.current !== null) window.clearTimeout(openT.current);
      openT.current = null;
      if (closeT.current !== null) window.clearTimeout(closeT.current);
      closeT.current = window.setTimeout(() => dispatch({ t: 'leave' }), HOVER_CLOSE_MS);
    },
  };
  /** After choosing an option: touch closes the flyout, mouse keeps it while hovering. */
  const pick = () => send({ t: 'pick', touch: lastTouch.current });
  const optionProps = {
    onPointerDown: (e: React.PointerEvent) => {
      lastTouch.current = e.pointerType === 'touch' || e.pointerType === 'pen';
    },
  };
  return { open: state.open, pinned: state.pinned, groupProps, rootProps, optionProps, pick, close: () => send({ t: 'close' }) };
}

export type FlyoutGroup = {
  id: string;
  label: string;
  icon: ReactNode;
  /** Highlight (a tool of this group is selected / the thing is on). */
  active?: boolean;
  danger?: boolean;
  badge?: number;
  /** No options: the button acts directly (e.g. mic toggle). */
  onClick?: () => void;
  disabled?: boolean;
  /** Options shown in the second column/row. */
  content?: ReactNode;
  testId?: string;
  /** Amber outline (admit while someone is waiting). */
  warn?: boolean;
};

export const BAR_BG = '#111827';
export function barBtn(active = false, extra?: CSSProperties): CSSProperties {
  return {
    position: 'relative',
    minWidth: 40,
    height: 40,
    padding: '0 6px',
    borderRadius: 10,
    border: '1px solid rgba(255,255,255,0.12)',
    background: active ? '#2563eb' : 'rgba(255,255,255,0.06)',
    color: '#e2e8f0',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    touchAction: 'manipulation',
    flex: 'none',
    ...extra,
  };
}

function Badge({ n }: { n?: number }) {
  if (!n) return null;
  return (
    <span style={{ position: 'absolute', top: -5, right: -5, minWidth: 16, height: 16, borderRadius: 8, background: '#f59e0b', color: '#111', fontSize: 10, fontWeight: 800, display: 'grid', placeItems: 'center', padding: '0 3px' }}>
      {n > 9 ? '9+' : n}
    </span>
  );
}

/**
 * `orient` = direction of the main line. `side` = where the options open:
 * 'after' (right of a vertical bar / below a horizontal one) or 'before'.
 */
export function FlyoutBar({
  groups,
  orient = 'vertical',
  side = 'after',
  label,
  head,
  tail,
  style,
  flyout,
}: {
  groups: FlyoutGroup[];
  orient?: 'vertical' | 'horizontal';
  side?: 'after' | 'before';
  label: string;
  head?: ReactNode;
  tail?: ReactNode;
  style?: CSSProperties;
  flyout?: ReturnType<typeof useFlyout>;
}) {
  const own = useFlyout();
  const f = flyout ?? own;
  const vertical = orient === 'vertical';
  const active = groups.find((g) => g.id === f.open && g.content);
  const btnRefs = useRef(new Map<string, HTMLButtonElement>());
  // Scroll cues (Dec 7 audit: on a phone in landscape the last tools sat below
  // the fold with no sign the bar scrolls). Shown only while the list overflows.
  const listRef = useRef<HTMLDivElement | null>(null);
  const [more, setMore] = useState({ before: false, after: false });
  const measureMore = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const pos = vertical ? el.scrollTop : el.scrollLeft;
    const max = vertical ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
    const next = { before: max > 2 && pos > 2, after: max > 2 && pos < max - 2 };
    setMore((cur) => (cur.before === next.before && cur.after === next.after ? cur : next));
  }, [vertical]);
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measureMore);
    ro.observe(el);
    measureMore();
    return () => ro.disconnect();
  }, [measureMore, groups.length]);
  const scrollList = (dir: 1 | -1) => {
    const el = listRef.current;
    if (!el) return;
    const by = Math.max(40, (vertical ? el.clientHeight : el.clientWidth) * 0.7) * dir;
    el.scrollBy(vertical ? { top: by, behavior: 'smooth' } : { left: by, behavior: 'smooth' });
  };
  const cue = (dir: 1 | -1) => (
    <button
      type="button"
      aria-label={dir > 0 ? 'More tools' : 'Earlier tools'}
      title={dir > 0 ? 'More tools' : 'Earlier tools'}
      data-testid={dir > 0 ? 'flyout-more-after' : 'flyout-more-before'}
      onClick={() => scrollList(dir)}
      style={{
        flex: '0 0 auto',
        [vertical ? 'width' : 'height']: '100%',
        [vertical ? 'height' : 'width']: 22,
        minWidth: 22,
        minHeight: 22,
        border: 0,
        borderRadius: 6,
        background: 'rgba(255,255,255,0.08)',
        color: '#cbd5e1',
        fontSize: 12,
        lineHeight: 1,
        cursor: 'pointer',
        padding: 0,
      }}
    >
      {vertical ? (dir > 0 ? '▼' : '▲') : dir > 0 ? '▶' : '◀'}
    </button>
  );
  const anchor = active ? btnRefs.current.get(active.id) : null;
  // The group list scrolls when the bar is longer than the screen (a phone in
  // landscape); the flyout lines up with the button where it is on screen.
  const rootEl = f.rootProps.ref.current;
  const anchorOffset = (() => {
    if (!anchor || !rootEl) return 0;
    const a = anchor.getBoundingClientRect(), r = rootEl.getBoundingClientRect();
    return vertical ? a.top - r.top : a.left - r.left;
  })();
  // Keep the open options on screen (Nov 29: on phones a menu for a low button
  // ran off the bottom, a wide one off the side). Measured after each open.
  const flyRef = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState<{ along: number; maxAlong: number; maxAcross: number } | null>(null);
  const activeId = active?.id ?? null;
  useIsoLayoutEffect(() => {
    const el = flyRef.current;
    if (!activeId || !el || !rootEl) {
      setFit(null);
      return;
    }
    const win = el.ownerDocument.defaultView ?? window;
    const root = rootEl.getBoundingClientRect();
    const fly = el.getBoundingClientRect();
    const next = fitFlyout({
      vertical,
      side,
      want: anchorOffset - 8,
      root: { x: root.left, y: root.top, w: root.width, h: root.height },
      fly: { w: fly.width, h: fly.height },
      viewport: { w: win.innerWidth, h: win.innerHeight },
    });
    setFit((cur) => (cur && cur.along === next.along && cur.maxAlong === next.maxAlong && cur.maxAcross === next.maxAcross ? cur : next));
  }, [activeId, anchorOffset, vertical, side, rootEl]);
  // Second line: absolutely placed next to the bar, lined up with its group button.
  const flyStyle: CSSProperties = {
    position: 'absolute',
    zIndex: 5,
    display: 'flex',
    flexDirection: vertical ? 'column' : 'row',
    flexWrap: 'wrap',
    gap: 6,
    padding: 8,
    background: BAR_BG,
    border: '1px solid rgba(255,255,255,0.14)',
    borderRadius: 12,
    boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
    maxHeight: vertical ? (fit ? fit.maxAlong : 'calc(100% - 8px)') : fit?.maxAcross,
    maxWidth: vertical ? fit?.maxAcross : fit ? fit.maxAlong : 'calc(100vw - 16px)',
    overflow: 'auto',
    overscrollBehavior: 'contain',
    ...(vertical
      ? { top: fit ? fit.along : Math.max(4, anchorOffset - 8), [side === 'after' ? 'left' : 'right']: '100%', [side === 'after' ? 'marginLeft' : 'marginRight']: 6 }
      : { left: fit ? fit.along : Math.max(4, anchorOffset - 8), [side === 'after' ? 'top' : 'bottom']: '100%', [side === 'after' ? 'marginTop' : 'marginBottom']: 6 }),
  };
  return (
    <div
      {...f.rootProps}
      role="toolbar"
      aria-label={label}
      aria-orientation={orient}
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: vertical ? 'column' : 'row',
        alignItems: 'center',
        gap: 6,
        padding: 6,
        background: BAR_BG,
        ...style,
      }}
    >
      {head}
      {more.before && cue(-1)}
      <div
        ref={listRef}
        data-flyout-list
        onScroll={() => {
          if (f.open) f.close();
          measureMore();
        }}
        style={{
          display: 'flex',
          flexDirection: vertical ? 'column' : 'row',
          alignItems: 'center',
          gap: 6,
          minHeight: 0,
          minWidth: 0,
          flex: '0 1 auto',
          [vertical ? 'overflowY' : 'overflowX']: 'auto',
          [vertical ? 'overflowX' : 'overflowY']: 'hidden',
          scrollbarWidth: 'none',
          // Room for the badges (top/right -5px) without widening the bar.
          margin: -6,
          padding: 6,
        }}
      >
      {groups.map((g) => (
        <button
          key={g.id}
          ref={(el) => {
            if (el) btnRefs.current.set(g.id, el);
            else btnRefs.current.delete(g.id);
          }}
          type="button"
          title={g.label}
          aria-label={g.label}
          data-testid={g.testId}
          disabled={g.disabled}
          style={barBtn(
            !!g.active || f.open === g.id,
            g.danger
              ? { background: '#b91c1c' }
              : g.warn
                ? { borderColor: '#f59e0b', color: '#fcd34d', background: 'transparent' }
                : g.disabled
                  ? { opacity: 0.45, cursor: 'default' }
                  : undefined
          )}
          {...(g.content ? f.groupProps(g.id) : { onClick: g.onClick })}
        >
          {g.icon}
          <Badge n={g.badge} />
        </button>
      ))}
      </div>
      {more.after && cue(1)}
      {tail}
      {active && (
        <div ref={flyRef} role="group" aria-label={active.label} data-flyout-open={active.id} style={flyStyle} {...f.optionProps} onClick={() => f.pick()}>
          {active.content}
        </div>
      )}
    </div>
  );
}
