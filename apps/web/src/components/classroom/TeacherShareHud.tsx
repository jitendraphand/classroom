'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconCam, IconCamOff, IconChat, IconFilm, IconGallery, IconMic, IconMicOff, IconScreen, IconUsers } from '@/components/ui/Icons';
import { cn } from '@/lib/cn';
import { toolbarInnerSize } from '@/lib/sideWindowGeometry';
import { floatInsets, useFloatDrag, type FloatPos } from './FloatingPanel';
import { whiteboardShareDockPos } from '@/lib/floatGeometry';
import { controlUrl, copyParentStyles, mountIn, waitForWindow } from './shareWindowDom';
import {
  BADGE_AMBER,
  BADGE_TEXT,
  FOCUS_BADGE_TEXT,
  FOCUS_RED,
  badgeText,
  shareToolbarIds,
  shareToolbarSeparators,
  type ShareToolbarId,
} from '@/lib/shareChrome';

/**
 * Teacher share controls.
 *
 * Window or tab capture: the controls float in a separate always-on-top window
 * (Document Picture-in-Picture where the browser has it, otherwise a
 * same-origin popup). That window is not part of the captured surface, so
 * students never see it.
 *
 * Entire-screen ("monitor") capture records every window on that screen,
 * including an always-on-top PiP window and the popup; no getDisplayMedia hint
 * or Region Capture can exclude another window from a monitor capture. So on
 * Chrome/Edge the published track is processed first: the window's rectangle
 * is painted black in every frame (lib/screenMaskPipeline.ts) and the PiP
 * stays. Where that is impossible (no insertable streams, several monitors
 * without the Window Management permission, unusable geometry) the window is
 * closed before publishing and the same controls render in the classroom tab
 * (`InlineShareDock`).
 *
 * Both are one horizontal pill: grip, Live, mic, camera, videos, then chat,
 * roster (raised hands are listed first there; Nov 29: no separate hands
 * button), and Stop. Eco and computer-sound are not
 * on this bar (no teacher control for them in the browser).
 */

export type RosterEntry = {
  id: string;
  displayName: string;
  role: string;
  mutedByTeacher?: boolean;
  isVisible?: boolean;
  handRaised?: boolean;
  handRaisedAt?: number | null;
  pinned?: boolean;
  focus?: import('@/lib/focusStatus').FocusStatus;
  focusIphone?: boolean;
  gradeDivision?: string | null;
  /** Student's camera is on (client report). Unmute needs it (Nov 25). */
  camOn?: boolean;
  /** Student's microphone track is on (LiveKit), for the 3-state mic button. */
  micLive?: boolean;
  /** School-app student ID (teacher view only), for search. */
  sid?: string | null;
  /** Asked to draw on the share / drawing now. */
  drawing?: boolean;
  /** Heartbeat is late, or LiveKit reports the link lost. Still on the roster. */
  reconnecting?: boolean;
};

export type TeacherShareHudProps = {
  /** Mount node that lives in the control window, not in the classroom page. */
  host: HTMLElement | null;
  hostWindow: Window | null;
  admitted: RosterEntry[];
  teacherMicOn: boolean;
  /** Dec 7: blocked by the browser or device: shows off with a "!", a click retries. */
  teacherMicBlocked?: boolean;
  teacherCamBlocked?: boolean;
  onToggleTeacherMic: () => void;
  onStopSharing: () => void;
  chatUnread: number;
  chat?: ReactNode;
  /** The teacher roster (same rows as the in-class roster), for the Roster panel. */
  roster?: ReactNode;
  /**
   * Videos panel of the share window: its mount node and size (null when
   * closed). The classroom portals the teacher + student tiles into it.
   */
  onVideosHost?: (el: HTMLElement | null, box: { w: number; h: number } | null) => void;
  onChatOpenChange?: (open: boolean) => void;
  /**
   * Video mode: the share is tuned for motion (a playing video) — smooth 30 fps
   * over sharpness, more bitrate — instead of sharp text/slides.
   */
  videoMode?: boolean;
  onVideoModeChange?: (on: boolean) => void;
  notice?: string;
  /** Students who left fullscreen or switched away. */
  focusAlertCount?: number;
  /** Students in the spotlight: amber ★n on the Roster button (Dec 3). */
  spotlightCount?: number;
  /** Render in the classroom page (monitor capture / no pop-out) instead of a portal. */
  inline?: boolean;
  teacherCamOn?: boolean;
  onToggleTeacherCam?: () => void;
  /** In-tab dock only: the in-page videos panel is shown / toggled. */
  videosOpen?: boolean;
  onToggleVideos?: () => void;
  /** Docked as a column on the right edge (whiteboard mode): panels open to its left. */
  vertical?: boolean;
  /** Label of the stop button (whiteboard mode: "Stop whiteboard"). */
  stopLabel?: string;
  /** End class button (whiteboard mode meeting column). */
  onEndClass?: () => void;
  /** Tooltip on the pill itself (for example why controls stayed in this tab). */
  toolbarTitle?: string;
};

type Panel = 'videos' | 'chat' | 'roster' | null;

/** First size of the controls window. The fit effect then matches the pill. */
const OPEN_W = 760;
const OPEN_H = 52;
/**
 * The toolbar's fitted size from the last time it was shown (Dec 3): a
 * re-opened window starts at that size instead of the wider default, which
 * Chrome would only correct on the next click inside it.
 */
const FIT_KEY = 'egurukul.shareToolbarSize';
let rememberedFit: { w: number; h: number } | null = null;
function openSize(): { w: number; h: number } {
  if (!rememberedFit) {
    try {
      const v = JSON.parse(window.localStorage.getItem(FIT_KEY) || 'null');
      if (v && v.w >= 200 && v.w <= 1200 && v.h >= 32 && v.h <= 120) rememberedFit = { w: v.w, h: v.h };
    } catch {
      /* ignore */
    }
  }
  return rememberedFit ?? { w: OPEN_W, h: OPEN_H };
}
function rememberFit(size: { w: number; h: number }) {
  rememberedFit = size;
  try {
    window.localStorage.setItem(FIT_KEY, JSON.stringify(size));
  } catch {
    /* ignore */
  }
}
/** Videos / Chat / Roster panel below the toolbar (the window grows to this). */
const PANEL_W = 520;
const PANEL_H = 560;

const POPUP_FEATURES =
  'popup=yes,width=860,height=72,menubar=no,toolbar=no,location=no,status=no,resizable=yes';

type PictureInPictureApi = {
  requestWindow: (opts: {
    width: number;
    height: number;
    preferInitialWindowPlacement?: boolean;
    /** Chrome 128+: hide the "back to tab" button on the window (Dec 3). */
    disallowReturnToOpener?: boolean;
  }) => Promise<Window>;
};

export type ShareControlSurface = {
  /**
   * `pip`: Document Picture-in-Picture (Chromium). `popup`: a normal window,
   * which IS captured when the teacher shares the entire screen.
   */
  kind: 'pip' | 'popup';
  window: Window;
  mount: HTMLElement;
  close: () => void;
};

let preparedWindow: Window | null = null;
/** Browsers without PiP no longer share (Dec 6, #113): no popup on pointer-down. */
const SHARE_POPUP_PREOPEN = false;

function pictureInPictureApi(): PictureInPictureApi | null {
  if (typeof window === 'undefined' || !window.isSecureContext) return null;
  const api = (window as Window & { documentPictureInPicture?: PictureInPictureApi })
    .documentPictureInPicture;
  if (!api || typeof api.requestWindow !== 'function') return null;
  return api;
}

export function supportsDocumentPip(): boolean {
  return pictureInPictureApi() !== null;
}


/**
 * Used to open the popup on pointer-down for Firefox and Safari. Since Dec 6
 * (#113) those browsers cannot share (no always-on-top toolbar), so nothing
 * is pre-opened; the popup stays only as a fallback if Chrome refuses PiP.
 */
export function preopenShareControls() {
  if (typeof window === 'undefined' || supportsDocumentPip() || !SHARE_POPUP_PREOPEN) return;
  if (preparedWindow && !preparedWindow.closed) return;
  const opened = window.open(controlUrl(), 'classroom-share-controls', POPUP_FEATURES);
  preparedWindow = opened;
  if (!opened) return;
  window.setTimeout(() => {
    if (preparedWindow === opened) {
      try {
        opened.close();
      } catch {
        /* ignore */
      }
      preparedWindow = null;
    }
  }, 2500);
}

function styleControlDocument(
  win: Window,
  mount: HTMLElement,
  kind: ShareControlSurface['kind']
): ShareControlSurface {
  const doc = win.document;
  doc.title = 'Share controls';
  const root = doc.documentElement;
  const body = doc.body;
  root.className = document.documentElement.className;
  body.className = document.body.className;
  root.style.background = '#0d1219';
  root.style.height = 'auto';
  body.style.margin = '0';
  body.style.minHeight = '0';
  body.style.height = 'auto';
  body.style.background = '#0d1219';
  // Bar is sticky at the top; if the window cannot grow, the panel scrolls.
  body.style.overflowX = 'hidden';
  body.style.overflowY = 'auto';
  // Toolbar pinned to the top-left even if the window opens larger than asked.
  body.style.display = 'block';
  body.style.alignItems = 'flex-start';
  mount.style.margin = '0';
  return {
    kind,
    window: win,
    mount,
    close: () => {
      try {
        win.close();
      } catch {
        /* ignore */
      }
    },
  };
}




function openPopupSurface(): Promise<ShareControlSurface | null> {
  const existing = preparedWindow && !preparedWindow.closed ? preparedWindow : null;
  preparedWindow = null;
  const win = existing ?? window.open(controlUrl(), 'classroom-share-controls', POPUP_FEATURES);
  if (!win) return Promise.resolve(null);
  return waitForWindow(win).then((ready) => {
    if (!ready || ready.closed) return null;
    try {
      copyParentStyles(ready);
      return styleControlDocument(ready, mountIn(ready), 'popup');
    } catch {
      return null;
    }
  });
}

/**
 * Call synchronously inside the share click, before any await, so the browser
 * still counts it as a user gesture. Chromium opens Document Picture-in-Picture.
 * Other browsers reuse the popup opened on pointer-down, or open one now.
 */
export function beginShareControls(): Promise<ShareControlSurface | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  const pip = pictureInPictureApi();
  if (pip) {
    let request: Promise<Window>;
    try {
      // Chrome otherwise reopens at the last size used on this site (e.g. with
      // a panel open) and refuses to shrink it without a click (Dec 3).
      const size = openSize();
      request = pip.requestWindow({
        width: size.w,
        height: size.h,
        preferInitialWindowPlacement: true,
        disallowReturnToOpener: true,
      });
    } catch {
      return openPopupSurface();
    }
    return request
      .then((win) => {
        copyParentStyles(win);
        // Opening the toolbar moves focus to it. Chrome only brings the shared
        // tab or window to the front when the class tab has focus (Dec 3, #96).
        try {
          window.focus();
        } catch {
          /* ignore */
        }
        return styleControlDocument(win, mountIn(win), 'pip');
      })
      .catch(() => openPopupSurface());
  }
  return openPopupSurface();
}

const HUD_CSS = `
.tsh{--bg:#0d1219;--line:rgba(255,255,255,.12);--text:#eef2ff;--dim:#94a3b8;--accent:#3385ff;--warn:#f59e0b;
display:block;width:max-content;margin:0;background:#0d1219;color:var(--text);
font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:12px;line-height:1.2}
.tsh *{box-sizing:border-box}
.tsh-bar{display:flex;align-items:center;gap:3px;flex-wrap:nowrap;width:max-content;min-width:100%;
padding:4px 6px;overflow-x:auto;background:#0d1219;position:sticky;top:0;z-index:2}
.tsh-panel{width:min(420px,100vw);max-height:280px;border-bottom:0;display:flex;flex-direction:column;border-top:1px solid var(--line);background:#0d1219}
.tsh-tip{padding:4px 8px;font-size:11px;color:#fde68a;background:rgba(245,158,11,.16);white-space:nowrap}
.tsh-live{font-size:8px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;padding:2px 6px;border-radius:999px;
color:#bbf7d0;border:1px solid rgba(34,197,94,.4);background:rgba(34,197,94,.14);white-space:nowrap}
.tsh-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.tsh-btn{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:4px;
height:30px;padding:0 8px;border-radius:8px;border:1px solid transparent;color:var(--text);
font-size:11px;font-weight:650;white-space:nowrap;position:relative;flex:0 0 auto}
.tsh-btn:hover{background:rgba(255,255,255,.1)}
.tsh-btn:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.tsh-btn[aria-pressed="true"]{background:#1d4ed8;border-color:#93c5fd}
.tsh-btn-danger{color:#f87171;background:transparent}
.tsh-btn-danger:hover{background:rgba(239,68,68,.28);border-color:rgba(239,68,68,.5)}
.tsh-btn[disabled]{opacity:.4;cursor:default}
.tsh-sep{width:1px;height:18px;background:var(--line);flex:0 0 auto}
.tsh-count{position:absolute;top:-4px;right:-4px;min-width:14px;height:14px;padding:0 3px;border-radius:999px;
background:${BADGE_AMBER};color:${BADGE_TEXT};font-size:9px;font-weight:800;display:inline-grid;place-items:center}
.tsh-spot{top:auto;bottom:-5px;right:-6px;background:#f59e0b;color:#0b1020}
.tsh-count-blue{background:var(--accent);color:#04122b}
.tsh-focus{background:${FOCUS_RED};color:${FOCUS_BADGE_TEXT};left:-4px;right:auto}
.tsh-pen-dot{position:absolute;bottom:-2px;left:-2px;width:8px;height:8px;border-radius:99px;background:#38bdf8;box-shadow:0 0 0 2px #0d1219}
.tsh-grip{width:12px;cursor:grab;color:#94a3b8;font-size:10px;letter-spacing:-1px;user-select:none;flex:0 0 auto}
.tsh-panel-head{display:flex;align-items:center;gap:6px;padding:4px 8px;border-bottom:1px solid var(--line)}
.tsh-panel-title{font-weight:650;font-size:11px;flex:1}
.tsh-scroll{flex:1 1 auto;min-height:0;overflow:auto;padding:6px 8px}
.tsh-empty{color:var(--dim);font-size:11px;text-align:center;padding:12px 8px;margin:0}
.tsh-more{display:block;width:100%;margin-top:6px;white-space:normal;text-align:center}
.tsh-person{display:flex;align-items:center;gap:4px;padding:3px 5px;border-radius:8px;background:rgba(255,255,255,.04);margin-bottom:4px}
.tsh-person-name{flex:1;min-width:70px;overflow-wrap:anywhere;white-space:normal;font-weight:600;font-size:11px}
.tsh-person-sub{font-size:10px;color:var(--dim);font-weight:500}
.tsh-chip{font-size:9px;font-weight:700;padding:1px 4px;border-radius:999px;border:1px solid var(--line);color:var(--dim)}
.tsh-chip-muted{color:#fcd34d;border-color:rgba(245,158,11,.4)}
.tsh-hand{display:inline-flex;vertical-align:-2px;margin-right:4px;color:#fcd34d}
.tsh-pin{display:inline-grid;place-items:center;padding:4px 6px}
.tsh-pin.is-on{background:#f59e0b;color:#111;border-color:#f59e0b}
.tsh-icon{display:inline-grid;place-items:center;width:28px;height:28px;padding:0;flex-shrink:0}
.tsh-icon.is-on{background:#f59e0b;color:#111;border-color:#f59e0b}
.tsh-icon.is-warn{color:#fcd34d;border-color:#f59e0b;background:transparent}
.tsh-mic-locked{color:#94a3b8;background:rgba(100,116,139,.18)}
.tsh-mic-allowed{color:#fcd34d;border-color:#f59e0b;background:transparent}
.tsh-mic-live{color:#6ee7b7;border-color:#10b981;background:rgba(16,185,129,.2)}
.tsh-person.is-raised{background:rgba(245,158,11,.18);box-shadow:inset 4px 0 0 #fbbf24}.tsh-hand-badge{display:inline-flex;align-items:center;gap:2px;flex:none;border-radius:999px;background:#fbbf24;color:#1c1917;font-size:10px;font-weight:800;line-height:1;padding:2px 6px}
.tsh-person .tsh-chip{max-width:84px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex-shrink:0}
.tsh-chat{height:220px;min-height:160px}
.tsh-pill{gap:2px;padding:3px 4px}
.tsh-pill-main{gap:5px;padding:0 6px}
.tsh-dot{width:8px;height:8px;border-radius:999px;background:#ef4444;box-shadow:0 0 0 3px rgba(239,68,68,.25);flex:0 0 auto}
.tsh-badge{display:inline-flex;align-items:center;gap:2px;height:18px;padding:0 5px;border-radius:999px;background:var(--warn);color:#1a1206;font-size:10px;font-weight:800}
.tsh-badge-dim{background:rgba(245,158,11,.25);color:#fde68a}
.tsh-badge-blue{background:var(--accent);color:#04122b}
.tsh-expand{color:var(--dim);font-size:10px}
.tsh-fill{min-height:100vh;display:flex;flex-direction:column;justify-content:center}
.tsh-side{width:100%;height:100%;display:flex;flex-direction:column}
.tsh-side .tsh-scroll{flex:1 1 auto;padding:8px}
.share-side-chat{height:100%;display:flex;flex-direction:column;padding:8px;box-sizing:border-box}
.tsh-search{width:100%;box-sizing:border-box;margin:0 0 8px;height:28px;padding:0 8px;border-radius:8px;border:1px solid var(--line);background:rgba(255,255,255,.06);color:var(--text);font:inherit;font-size:12px}
.tsh-search:focus{outline:none;border-color:rgba(51,133,255,.7)}
.tsh-inline{width:auto;max-width:calc(100vw - 16px)}
.tsh-inline .tsh-bar{flex-wrap:nowrap;width:max-content;min-width:0;position:static}
.tsh-inline .tsh-panel{width:min(420px,calc(100vw - 16px));max-height:min(280px,45vh)}
.tsh-inline .tsh-chat{height:min(220px,35vh)}
.tsh-vertical{display:flex;flex-direction:row-reverse;align-items:stretch;height:100%;width:auto;max-width:none}
.tsh-vertical .tsh-bar{flex-direction:column;flex-wrap:nowrap;width:auto;min-width:0;height:100%;overflow-y:auto;overflow-x:hidden;position:static;padding:6px 4px;gap:4px}
.tsh-vertical .tsh-btn{height:34px;min-width:34px}
.tsh-vertical .tsh-sep{width:20px;height:1px}
.tsh-vertical .tsh-panel{width:min(340px,40vw);max-height:none;height:100%;border-top:0;border-right:1px solid var(--line)}
.tsh-vertical .tsh-chat{height:auto;flex:1 1 auto;min-height:0}
.tsh-vertical .tsh-tip{white-space:normal;max-width:200px}
.tsh-open{display:flex;flex-direction:column;width:100%;height:100vh;overflow:hidden}
.tsh-open .tsh-bar{flex:0 0 auto;position:static}
.tsh-pane{display:flex;flex-direction:column;min-height:0;border-top:1px solid var(--line);background:#0d1219}
.tsh-open .tsh-pane{flex:1 1 auto}
.tsh-inline .tsh-pane{width:min(480px,calc(100vw - 16px));height:min(420px,55vh)}
.tsh-pane-head{display:flex;align-items:center;gap:6px;padding:4px 6px 4px 10px;border-bottom:1px solid var(--line);flex:0 0 auto}
.tsh-close{font-size:18px;font-weight:500;width:28px;padding:0}
.tsh-pane-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden}
.tsh-videos{flex:1 1 auto;min-height:0;width:100%;overflow:hidden}
.tsh-chat-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;padding:8px}
.tsh-roster-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;padding:8px}
`;

export function TeacherShareHud(props: TeacherShareHudProps) {
  const {
    host,
    hostWindow,
    admitted,
    teacherMicOn,
    teacherMicBlocked = false,
    teacherCamBlocked = false,
    onToggleTeacherMic,
    onStopSharing,
    chatUnread,
    chat,
    roster,
    onChatOpenChange,
    videoMode = false,
    onVideoModeChange,
    notice,
    inline = false,
    focusAlertCount = 0,
    spotlightCount = 0,
    teacherCamOn,
    onToggleTeacherCam,
    videosOpen = false,
    onToggleVideos,
    onVideosHost,
    toolbarTitle,
  } = props;

  const [panel, setPanel] = useState<Panel>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const lastFit = useRef<{ w: number; h: number } | null>(null);
  // Nothing opens a panel by itself: Document PiP and pop-ups refuse
  // resizeTo() without a user gesture, so an auto-opened panel could not grow
  // the window. The teacher opens Videos, Chat or Roster with a click.

  useEffect(() => {
    onChatOpenChange?.(panel === 'chat');
  }, [panel, onChatOpenChange]);

  useEffect(() => {
    return () => onChatOpenChange?.(false);
  }, [onChatOpenChange]);

  // Videos tab: hand the mount (and its size) to the classroom, which portals
  // the same teacher + student tiles in (TeacherPeersFloat embed mode).
  const [videosEl, setVideosEl] = useState<HTMLDivElement | null>(null);
  const onVideosHostRef = useRef(onVideosHost);
  onVideosHostRef.current = onVideosHost;
  useEffect(() => {
    const el = panel === 'videos' && !inline ? videosEl : null;
    if (!el) {
      onVideosHostRef.current?.(null, null);
      return;
    }
    const view = el.ownerDocument.defaultView as (Window & { ResizeObserver?: typeof ResizeObserver }) | null;
    const report = () => {
      const r = el.getBoundingClientRect();
      onVideosHostRef.current?.(el, { w: Math.floor(r.width), h: Math.floor(r.height) });
    };
    report();
    const RO = view?.ResizeObserver ?? (typeof ResizeObserver !== 'undefined' ? ResizeObserver : null);
    const ro = RO ? new RO(report) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
    };
  }, [panel, videosEl, inline]);
  useEffect(() => () => onVideosHostRef.current?.(null, null), []);

  // Grow the window when a panel opens (the click is the user gesture the
  // browser needs). Switching between Videos / Chat / Roster keeps the size
  // the teacher chose; closing the panel shrinks back to the toolbar.
  // Runs inside the panel button's click (Dec 3, #98): Chrome allows one
  // resizeTo() per click in a Picture-in-Picture window, so it must happen
  // here, synchronously, and nothing else may resize on that click first.
  const growForPanel = () => {
    const win = hostWindow;
    const root = rootRef.current;
    if (!win || win.closed || !root || inline) return;
    root.style.zoom = '';
    const bar = root.querySelector('.tsh-bar') as HTMLElement | null;
    const barW = bar ? bar.scrollWidth : OPEN_W;
    const barH = bar ? bar.offsetHeight : OPEN_H;
    const availH = (win.screen && win.screen.availHeight) || 900;
    const size = { w: Math.max(barW, PANEL_W), h: Math.min(barH + PANEL_H, Math.max(240, availH - 80)) };
    const extraW = win.innerWidth > 0 ? Math.max(0, win.outerWidth - win.innerWidth) : 0;
    const extraH = win.innerHeight > 0 ? Math.max(0, win.outerHeight - win.innerHeight) : 0;
    try {
      win.resizeTo(size.w + extraW, size.h + extraH);
    } catch {
      /* some browsers refuse resize without a gesture */
    }
  };

  useEffect(() => {
    const win = hostWindow;
    const root = rootRef.current;
    if (!win || !root || win.closed || panel) return;
    // Document PiP refuses resizeTo() without a click. If the content grew on
    // its own (a badge, a notice), shrink it to fit instead of clipping the
    // Stop button; the next click in the toolbar resizes the window properly.
    const applyZoom = () => {
      if (win.closed) return;
      const want = lastFit.current;
      if (!want) return;
      const zw = win.innerWidth > 0 && want.w > win.innerWidth + 1 ? win.innerWidth / want.w : 1;
      const zh = win.innerHeight > 0 && want.h > win.innerHeight + 1 ? win.innerHeight / want.h : 1;
      const z = Math.max(0.6, Math.min(zw, zh));
      root.style.zoom = z < 0.999 ? String(z) : '';
    };
    // Any click is the gesture Chrome needs to resize: fix a window that
    // opened too big (or was zoomed to fit) on the first click (Dec 3).
    // ...but not on a panel button: that click's one resize is for the panel (#98).
    const onPointer = (e: Event) => {
      const t = e.target as Element | null;
      if (t && typeof t.closest === 'function' && t.closest('[data-panel-toggle]')) return;
      fit();
    };
    const fit = () => {
      if (win.closed) return;
      root.style.zoom = '';
      const bar = root.querySelector('.tsh-bar') as HTMLElement | null;
      let barW = 0;
      let barH = 0;
      if (bar) {
        const styles = win.getComputedStyle(bar);
        const gap = parseFloat(styles.columnGap || styles.gap || '0') || 0;
        const kids = Array.from(bar.children) as HTMLElement[];
        barW = kids.reduce((sum, el, i) => sum + el.offsetWidth + (i ? gap : 0), 0);
        barW += (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0);
        barH = bar.offsetHeight;
      }
      const contentH = notice ? root.scrollHeight : barH || root.scrollHeight;
      const size = toolbarInnerSize({ w: barW, h: contentH }, { panel: !!notice });
      if (bar) bar.style.maxWidth = barW > 980 ? '978px' : '';
      lastFit.current = size;
      if (!notice && barW > 0) rememberFit(size);
      if (Math.abs(win.innerWidth - size.w) <= 1 && Math.abs(win.innerHeight - size.h) <= 1) return;
      const extraW = win.innerWidth > 0 ? Math.max(0, win.outerWidth - win.innerWidth) : 0;
      const extraH = win.innerHeight > 0 ? Math.max(0, win.outerHeight - win.innerHeight) : 0;
      try {
        win.resizeTo(size.w + extraW, size.h + extraH);
      } catch {
        /* some browsers refuse resize without a gesture */
      }
      lastFit.current = size;
      win.requestAnimationFrame(applyZoom);
      win.setTimeout(applyZoom, 200);
    };
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(root);
    win.addEventListener('resize', applyZoom);
    win.document.addEventListener('pointerdown', onPointer, true);
    return () => {
      ro?.disconnect();
      win.removeEventListener('resize', applyZoom);
      win.document.removeEventListener('pointerdown', onPointer, true);
    };
  }, [hostWindow, panel, videoMode, notice]);

  // Raised hands (for the Roster badge).
  const hands = useMemo(() => admitted.filter((a) => a.role === 'STUDENT' && a.handRaised), [admitted]);

  // Shrink to the toolbar inside the Stop click (a user gesture) before the
  // window closes, so Chrome remembers the small size for the next share.
  const stopAndShrink = () => {
    const win = hostWindow;
    const size = lastFit.current;
    if (win && !win.closed && !inline && size) {
      const extraW = win.innerWidth > 0 ? Math.max(0, win.outerWidth - win.innerWidth) : 0;
      const extraH = win.innerHeight > 0 ? Math.max(0, win.outerHeight - win.innerHeight) : 0;
      try {
        win.resizeTo(size.w + extraW, size.h + extraH);
      } catch {
        /* ignore */
      }
    }
    onStopSharing();
  };

  const togglePanel = (next: Exclude<Panel, null>) => {
    // Opening from the bare toolbar: grow now, inside this click.
    if (!panel) growForPanel();
    setPanel((cur) => (cur === next ? null : next));
  };

  if (!host && !inline) return null;

  const toolbarIds = shareToolbarIds({
    video: !!onVideoModeChange,
    videos: inline ? !!onToggleVideos : true,
  });
  const sepBefore = new Set<string>(shareToolbarSeparators(toolbarIds).map((s) => s.before));
  const videosShown = inline ? videosOpen : panel === 'videos';
  const chatShown = panel === 'chat';
  const rosterShown = panel === 'roster';
  const shareControl = (id: ShareToolbarId): ReactNode => {
    switch (id) {
      case 'grip':
        return (
          <span className="tsh-grip" title="Drag" aria-hidden>
            ⋮⋮
          </span>
        );
      case 'live':
        return <span className="tsh-live">Live</span>;
      case 'mic':
        return (
          <button
            type="button"
            className="tsh-btn"
            data-testid="hud-mic"
            aria-pressed={!teacherMicOn || teacherMicBlocked}
            onClick={onToggleTeacherMic}
            aria-label={teacherMicBlocked ? 'Microphone blocked: click to fix' : teacherMicOn ? 'Mute mic' : 'Unmute mic'}
            title={teacherMicBlocked ? 'Microphone blocked: click to fix' : teacherMicOn ? 'Mute mic' : 'Unmute mic'}
            style={teacherMicBlocked ? { position: 'relative' } : undefined}
          >
            {teacherMicOn && !teacherMicBlocked ? <IconMic size={15} /> : <IconMicOff size={15} />}
            {teacherMicBlocked && <HudBlockedBadge />}
          </button>
        );
      case 'cam':
        return onToggleTeacherCam ? (
          <button
            type="button"
            className="tsh-btn"
            data-testid="hud-cam"
            aria-pressed={!teacherCamOn || teacherCamBlocked}
            onClick={onToggleTeacherCam}
            aria-label={teacherCamBlocked ? 'Camera blocked: click to fix' : teacherCamOn ? 'Turn your camera off' : 'Turn your camera on'}
            title={teacherCamBlocked ? 'Camera blocked: click to fix' : teacherCamOn ? 'Your camera is on. Click to turn it off' : 'Your camera is off. Click to turn it on'}
            style={teacherCamBlocked ? { position: 'relative' } : undefined}
          >
            {teacherCamOn && !teacherCamBlocked ? <IconCam size={15} /> : <IconCamOff size={15} />}
            {teacherCamBlocked && <HudBlockedBadge />}
          </button>
        ) : null;
      case 'video':
        return onVideoModeChange ? (
          <button
            type="button"
            className="tsh-btn"
            data-testid="hud-smooth"
            aria-pressed={videoMode}
            onClick={() => onVideoModeChange(!videoMode)}
            title={
              videoMode
                ? 'Smooth mode on: smooth 30 fps for a playing video. Click for sharp slides and text.'
                : 'Playing a video? Smooth mode sends smooth 30 fps (slides and text get slightly softer).'
            }
            aria-label={videoMode ? 'Smooth mode on (turn off for slides)' : 'Smooth mode, for playing a video'}
          >
            <IconFilm size={15} />
            Smooth
          </button>
        ) : null;
      case 'videos':
        return (
          <button
            type="button"
            className="tsh-btn"
            data-testid="hud-videos"
            aria-pressed={videosShown}
            data-panel-toggle=""
            onClick={() => (inline ? onToggleVideos?.() : togglePanel('videos'))}
            aria-label={videosShown ? 'Close videos' : 'Open videos (you and your students)'}
            title={videosShown ? 'Close videos' : 'Videos: you and your students'}
          >
            <IconGallery size={15} />
            Videos
          </button>
        );
      case 'chat':
        return (
          <button
            type="button"
            className="tsh-btn"
            data-testid="hud-chat"
            aria-pressed={chatShown}
            data-panel-toggle=""
            onClick={() => togglePanel('chat')}
            aria-label={chatShown ? 'Close chat' : 'Open chat'}
            title={chatShown ? 'Close chat' : 'Chat'}
          >
            <IconChat size={15} />
            {chatUnread > 0 && !chatShown ? <span className="tsh-count">{badgeText(chatUnread)}</span> : null}
          </button>
        );
      case 'people':
        return (
          <button
            type="button"
            className="tsh-btn"
            aria-pressed={rosterShown}
            data-panel-toggle=""
            onClick={() => togglePanel('roster')}
            aria-label={rosterShown ? 'Close roster' : 'Open roster'}
            title={hands.length > 0 ? `Roster (${hands.length} raised ${hands.length === 1 ? 'hand' : 'hands'}, listed first)` : 'Roster'}
            data-testid="hud-roster"
          >
            <IconUsers size={15} />
            {hands.length > 0 && !rosterShown ? <span className="tsh-count" data-testid="hud-hands-count">{badgeText(hands.length)}</span> : null}
            {focusAlertCount > 0 ? (
              <span
                className="tsh-count tsh-focus"
                data-testid="tsh-focus-alert"
                title={`${focusAlertCount} left fullscreen`}
                style={{ background: FOCUS_RED, color: FOCUS_BADGE_TEXT, left: -4, right: 'auto' }}
              >
                ⛶{badgeText(focusAlertCount)}
              </span>
            ) : null}
            {spotlightCount > 0 ? (
              <span
                className="tsh-count tsh-spot"
                data-testid="hud-spot-count"
                title={`${spotlightCount} in the spotlight`}
              >
                ★{spotlightCount}
              </span>
            ) : null}
          </button>
        );
      case 'stop':
        return (
          <button
            type="button"
            className="tsh-btn tsh-btn-danger"
            data-testid="hud-stop"
            onClick={stopAndShrink}
            title={props.stopLabel ?? 'Stop sharing'}
            aria-label={props.stopLabel ?? 'Stop sharing screen'}
          >
            <IconScreen size={15} />
            Stop
          </button>
        );
      default:
        return null;
    }
  };

  const paneTitle = panel === 'videos' ? 'Videos' : panel === 'chat' ? 'Chat' : 'Roster';
  const open = !!panel;
  const tree = (
    <div
      ref={rootRef}
      className={cn(
        'tsh',
        props.vertical && 'tsh-inline tsh-vertical',
        !props.vertical && inline && 'tsh-inline',
        !props.vertical && !inline && (open ? 'tsh-open' : !notice ? 'tsh-fill' : null)
      )}
      role="region"
      aria-label="Share controls"
    >
      <style>{HUD_CSS}</style>
      <div className="tsh-bar" role="toolbar" aria-label="Share tools" data-testid="share-toolbar" title={toolbarTitle}>
        {toolbarIds.map((id) => (
          <Fragment key={id}>
            {sepBefore.has(id) ? <span className="tsh-sep" aria-hidden /> : null}
            {shareControl(id)}
          </Fragment>
        ))}
      </div>
      {notice ? <div className="tsh-tip">{notice}</div> : null}

      {panel && (
        <div className="tsh-pane" data-testid={`hud-pane-${panel}`} role="region" aria-label={paneTitle}>
          <div className="tsh-pane-head">
            <span className="tsh-panel-title">{paneTitle}</span>
            <button type="button" className="tsh-btn tsh-close" onClick={() => setPanel(null)} aria-label={`Close ${paneTitle.toLowerCase()}`} title="Close">
              ×
            </button>
          </div>
          <div className="tsh-pane-body">
            {panel === 'videos' && <div ref={setVideosEl} className="tsh-videos" data-testid="hud-videos-host" />}
            {panel === 'chat' && <div className="tsh-chat-body">{chat}</div>}
            {panel === 'roster' && <div className="tsh-roster-body">{roster}</div>}
          </div>
        </div>
      )}
    </div>
  );

  if (inline || !host) return tree;
  return createPortal(tree, host);
}

/**
 * In-page home for the share controls when no floating window may be used
 * (entire-screen capture) or none could be opened (pop-up blocked, teacher
 * closed it). Draggable by its grip, remembered across shares, and kept on
 * screen on resize / rotation.
 */
export function InlineShareDock({
  children,
  hint,
  title,
  onPopOut,
  action,
  avoidLeft = 0,
}: {
  children: ReactNode;
  hint?: string;
  /** Tooltip for the dock when the yellow position notice is not shown. */
  title?: string;
  compact?: boolean;
  /** Extra header control (e.g. allow multi-monitor floating controls). */
  action?: ReactNode;
  /** Re-open the floating window (only offered for window/tab captures). */
  onPopOut?: () => void;
  /**
   * While the whiteboard is shown, keep this dock to the right of the tool
   * column and remember that spot separately from the share-mode dock.
   */
  avoidLeft?: number;
}) {
  const paneRef = useRef<HTMLDivElement | null>(null);
  const defaultPos = useCallback((): FloatPos => {
    if (avoidLeft > 0 && typeof window !== 'undefined') {
      const el = paneRef.current;
      const w = el?.offsetWidth || 280;
      const h = el?.offsetHeight || 44;
      return whiteboardShareDockPos({ w, h }, { w: window.innerWidth, h: window.innerHeight }, floatInsets().top, avoidLeft);
    }
    return { x: 12, y: 72 };
  }, [avoidLeft]);
  const { pos, handleProps } = useFloatDrag({
    id: avoidLeft > 0 ? 'share_controls_wb' : 'share_controls_v2',
    paneRef,
    defaultPos,
    extraInsets: avoidLeft > 0 ? () => ({ left: avoidLeft }) : undefined,
    insetKey: avoidLeft > 0 ? `wb-${avoidLeft}` : 'dock',
  });
  const fallback = avoidLeft > 0 ? { x: avoidLeft + 8, y: 72 } : { x: 12, y: 72 };
  return (
    <div
      ref={paneRef}
      className="share-inline-dock"
      data-testid="share-inline-dock"
      style={pos ? { left: pos.x, top: pos.y } : { left: fallback.x, top: fallback.y }}
      role="region"
      aria-label="Share controls (in this tab)"
      title={title}
      {...handleProps}
    >
      {children}
      {(action || onPopOut) && (
        <div className="share-inline-actions" data-no-drag>
          {action}
          {onPopOut && (
            <button type="button" className="share-inline-btn" onClick={onPopOut}>
              Pop out
            </button>
          )}
        </div>
      )}
      {hint ? <p className="share-inline-hint">{hint}</p> : null}
    </div>
  );
}

/** Blocked "!" for the share toolbar (inline styles: it can render in its own window). */
function HudBlockedBadge() {
  return (
    <span
      aria-hidden
      data-testid="media-blocked-badge"
      style={{ position: 'absolute', right: -3, top: -3, width: 14, height: 14, borderRadius: 7, background: '#fbbf24', color: '#0f172a', font: '700 10px/14px system-ui, sans-serif', textAlign: 'center', pointerEvents: 'none' }}
    >
      !
    </span>
  );
}
