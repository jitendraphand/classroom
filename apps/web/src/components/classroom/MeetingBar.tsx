'use client';

/**
 * Whiteboard meeting column, docked on the right: mic, camera, chat, roster,
 * student videos, class info, Stop whiteboard.
 * Nov 29: no Leave/End here (Stop whiteboard returns to the class home, which
 * has them), and no Mute all or annotate menu (both live in the roster: Mute
 * all at its top, the pen button by each student's name).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { notifyFloatBounds } from './FloatingPanel';
import { IconCam, IconCamOff, IconChat, IconMic, IconMicOff, IconScreen, IconUsers, IconVideo } from '@/components/ui/Icons';
import { FlyoutBar, barBtn, type FlyoutGroup } from '@/lib/whiteboard/FlyoutBar';
import { BlockedBadge } from './Controls';
import { MEETING_BAR_PX, focusAlertDanger, peopleBadgeCount } from '@/lib/shareChrome';
import { useWords } from './meetingMode';

export type MeetingPerson = { id: string; displayName: string };

export function WhiteboardMeetingBar({
  micOn,
  onToggleMic,
  camOn,
  onToggleCam,
  micBlocked = false,
  camBlocked = false,
  chatUnread,
  chatOpen,
  onToggleChat,
  hands,
  focusAlerts,
  rosterOpen,
  onToggleRoster,
  info,
  videosOn,
  onToggleVideos,
  onStopWhiteboard,
  onPauseWhiteboard,
}: {
  micOn: boolean;
  onToggleMic: () => void;
  camOn: boolean;
  onToggleCam: () => void;
  /** Dec 7: blocked by the browser or device: shows off, a tap retries. */
  micBlocked?: boolean;
  camBlocked?: boolean;
  chatUnread: number;
  chatOpen: boolean;
  onToggleChat: () => void;
  hands: number;
  focusAlerts: number;
  rosterOpen: boolean;
  onToggleRoster: () => void;
  /** Class info (i) button, hover/tap (Nov 25: replaces the teacher header). */
  info?: ReactNode;
  videosOn: boolean;
  onToggleVideos: () => void;
  onStopWhiteboard: () => void;
  /** Close for now, keep the board for this class (Dec 3). */
  onPauseWhiteboard?: () => void;
}) {
  const w = useWords();
  // Floats (roster, chat, videos, spotlight) re-clamp left of this bar when it
  // appears and spread back when it goes (Nov 25).
  useEffect(() => {
    notifyFloatBounds();
    return () => {
      requestAnimationFrame(() => notifyFloatBounds());
    };
  }, []);
  const ic = (node: ReactNode) => node;
  const groups: FlyoutGroup[] = [
    {
      id: 'mic',
      label: micBlocked ? 'Microphone blocked: tap to fix' : micOn ? 'Mute microphone' : 'Unmute microphone',
      icon: ic(micBlocked ? <span className="relative inline-flex"><IconMicOff size={18} /><BlockedBadge /></span> : micOn ? <IconMic size={18} /> : <IconMicOff size={18} />),
      danger: !micOn || micBlocked,
      onClick: onToggleMic,
      testId: 'wbm-mic',
    },
    {
      id: 'cam',
      label: camBlocked ? 'Camera blocked: tap to fix' : camOn ? 'Turn camera off' : 'Turn camera on',
      icon: ic(camBlocked ? <span className="relative inline-flex"><IconCamOff size={18} /><BlockedBadge /></span> : camOn ? <IconCam size={18} /> : <IconCamOff size={18} />),
      danger: camBlocked,
      onClick: onToggleCam,
      testId: 'wbm-cam',
    },
    {
      id: 'chat',
      label: chatOpen ? 'Close chat' : 'Open chat',
      icon: ic(<IconChat size={18} />),
      badge: chatOpen ? 0 : chatUnread,
      active: chatOpen,
      onClick: onToggleChat,
      testId: 'wbm-chat',
    },
    {
      id: 'people',
      label: rosterOpen ? 'Close roster' : 'Open roster',
      // Same icon and name as the class toolbar and share controls ("Roster");
      // raised hands and fullscreen alerts are the badge.
      icon: ic(<IconUsers size={18} />),
      badge: peopleBadgeCount(hands, focusAlerts),
      danger: focusAlertDanger(focusAlerts),
      active: rosterOpen,
      onClick: onToggleRoster,
      testId: 'wbm-people',
    },
    {
      id: 'videos',
      label: w(videosOn ? 'Close student videos' : 'Show student videos'),
      icon: ic(<IconVideo size={18} />),
      active: videosOn,
      onClick: onToggleVideos,
      testId: 'wbm-videos',
    },
  ];
  const tail = (
    <>
      {info ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '4px 0' }} data-testid="wbm-info">
          {info}
        </div>
      ) : null}
      <span style={{ flex: 1 }} />
      <StopOrPause onStop={onStopWhiteboard} onPause={onPauseWhiteboard} />
    </>
  );
  return (
    <div data-testid="meeting-bar" data-float-bound="right" style={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: MEETING_BAR_PX, zIndex: 110 }}>
      <FlyoutBar
        groups={groups}
        orient="vertical"
        side="before"
        label="Meeting"
        tail={tail}
        style={{ height: '100%', width: MEETING_BAR_PX, boxSizing: 'border-box', borderLeft: '1px solid #ffffff1f', borderRadius: 0 }}
      />
    </div>
  );
}

/**
 * The red Stop button (Dec 3): hovering or clicking it offers Pause (close
 * for now, the Whiteboard button reopens this same board during the class)
 * or Stop (close and clear the board).
 */
function StopOrPause({ onStop, onPause }: { onStop: () => void; onPause?: () => void }) {
  const [open, setOpen] = useState(false);
  const closeT = useRef<number | null>(null);
  const keep = () => {
    if (closeT.current !== null) window.clearTimeout(closeT.current);
    closeT.current = null;
  };
  const show = () => {
    keep();
    setOpen(true);
  };
  const hideSoon = () => {
    keep();
    closeT.current = window.setTimeout(() => setOpen(false), 350);
  };
  useEffect(() => () => keep(), []);
  // Touch (Dec 3, #99): hover events fire as the finger lifts, which closed the
  // menu before an option could be tapped. Only a mouse opens/closes on hover;
  // a tap toggles it, and a tap outside closes it.
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const t = window.setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [open]);
  if (!onPause) {
    return (
      <button type="button" style={barBtn(false, { background: '#b91c1c', width: 40 })} title="Stop whiteboard sharing" aria-label="Stop whiteboard sharing" data-testid="wbm-stop" onClick={onStop}>
        <IconScreen size={18} />
      </button>
    );
  }
  const item = (bg: string) => ({
    display: 'flex', alignItems: 'center', gap: 6, width: '100%', padding: '8px 10px', border: 0, borderRadius: 8,
    background: bg, color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer', textAlign: 'left' as const, whiteSpace: 'nowrap' as const,
  });
  return (
    <div
      ref={boxRef}
      style={{ position: 'relative' }}
      onPointerEnter={(e) => e.pointerType === 'mouse' && show()}
      onPointerLeave={(e) => e.pointerType === 'mouse' && hideSoon()}
    >
      <button
        type="button"
        style={barBtn(open, { background: '#b91c1c', width: 40 })}
        title="Pause or stop the whiteboard"
        aria-label="Pause or stop the whiteboard"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="wbm-stop"
        onPointerDown={keep}
        // Opens (never toggles shut: hover already opened it for a mouse);
        // an option, a tap outside or the mouse leaving closes it.
        onClick={show}
      >
        <IconScreen size={18} />
      </button>
      {open && (
        <div
          role="menu"
          data-testid="wbm-stop-menu"
          style={{ position: 'absolute', right: 'calc(100% + 8px)', bottom: 0, width: 230, padding: 6, borderRadius: 12, background: '#0d1219', border: '1px solid rgba(255,255,255,0.14)', boxShadow: '0 10px 30px rgba(0,0,0,0.45)', display: 'grid', gap: 4, zIndex: 5 }}
        >
          <button type="button" role="menuitem" data-testid="wbm-pause" style={item('#1e293b')} onClick={() => { setOpen(false); onPause(); }}>
            ❚❚ Pause
            <span style={{ fontWeight: 400, fontSize: 11, color: '#94a3b8' }}>keep this board</span>
          </button>
          <button type="button" role="menuitem" data-testid="wbm-stop-confirm" style={item('#b91c1c')} onClick={() => { setOpen(false); onStop(); }}>
            ■ Stop
            <span style={{ fontWeight: 400, fontSize: 11, color: '#fecaca' }}>clear the board</span>
          </button>
        </div>
      )}
    </div>
  );
}
