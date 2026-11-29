'use client';

/**
 * Whiteboard meeting column, docked on the right: mic, camera, chat, roster,
 * student videos, class info, Stop whiteboard.
 * Nov 29: no Leave/End here (Stop whiteboard returns to the class home, which
 * has them), and no Mute all or annotate menu (both live in the roster: Mute
 * all at its top, the pen button by each student's name).
 */
import { useEffect, type ReactNode } from 'react';
import { notifyFloatBounds } from './FloatingPanel';
import { IconCam, IconCamOff, IconChat, IconMic, IconMicOff, IconScreen, IconUsers, IconVideo } from '@/components/ui/Icons';
import { FlyoutBar, barBtn, type FlyoutGroup } from '@/lib/whiteboard/FlyoutBar';
import { MEETING_BAR_PX, focusAlertDanger, peopleBadgeCount } from '@/lib/shareChrome';

export type MeetingPerson = { id: string; displayName: string };

export function WhiteboardMeetingBar({
  micOn,
  onToggleMic,
  camOn,
  onToggleCam,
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
}: {
  micOn: boolean;
  onToggleMic: () => void;
  camOn: boolean;
  onToggleCam: () => void;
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
}) {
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
      label: micOn ? 'Mute microphone' : 'Unmute microphone',
      icon: ic(micOn ? <IconMic size={18} /> : <IconMicOff size={18} />),
      danger: !micOn,
      onClick: onToggleMic,
      testId: 'wbm-mic',
    },
    {
      id: 'cam',
      label: camOn ? 'Turn camera off' : 'Turn camera on',
      icon: ic(camOn ? <IconCam size={18} /> : <IconCamOff size={18} />),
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
      label: videosOn ? 'Close student videos' : 'Show student videos',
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
      <button type="button" style={barBtn(false, { background: '#b91c1c', width: 40 })} title="Stop whiteboard sharing" aria-label="Stop whiteboard sharing" data-testid="wbm-stop" onClick={onStopWhiteboard}>
        <IconScreen size={18} />
      </button>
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
