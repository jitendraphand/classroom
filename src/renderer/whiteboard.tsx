import { installErrorReporter } from './errorReporter';
installErrorReporter('whiteboard');
import { useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import type { PanelSnapshot } from '../shared/actions';
import { WhiteboardBoard } from '../shared/web/whiteboard/WhiteboardBoard';
import { FlyoutBar, barBtn, type FlyoutGroup } from '../shared/web/whiteboard/FlyoutBar';
import type { WhiteboardSession } from '../shared/web/whiteboard/session';
import type { Op } from '../shared/web/whiteboard/model';
import type { IconName } from './icons';
import { Icon } from './teacherViews';
import type { WbMeeting } from './whiteboardHost';
import { setAssetUrlResolver } from '../shared/web/whiteboard/render';

/**
 * Whiteboard window: the class window hands over its session (same renderer
 * process). Board tools dock LEFT (grouped flyout bar from the web board), the
 * meeting bar docks RIGHT (mic, camera, chat, roster, student videos, Stop).
 * Student videos float in their own window.
 */
const ic = (n: IconName) => <Icon name={n} size={18} />;

export function MeetingBar({ meeting, onStop }: { meeting: WbMeeting; onStop: () => void }) {
  const snap: PanelSnapshot = useSyncExternalStore(meeting.subscribe, meeting.snapshot);
  const hud = snap.hud;
  const send = meeting.send;
  // Same column as the website's whiteboard meeting bar (Nov 29): mic, camera,
  // chat, roster, student videos, then Stop. No Leave / End (the class window
  // has them after Stop), no Mute all or annotate menu (both in the roster).
  const groups: FlyoutGroup[] = [
    { id: 'mic', label: hud.micOn ? 'Mute microphone' : 'Unmute microphone', icon: ic(hud.micOn ? 'mic' : 'micOff'), danger: !hud.micOn, onClick: () => send({ type: 'toggle-mic' }), testId: 'wbm-mic' },
    { id: 'cam', label: hud.camOn ? 'Turn camera off' : 'Turn camera on', icon: ic(hud.camOn ? 'cam' : 'camOff'), onClick: () => send({ type: 'toggle-cam' }), testId: 'wbm-cam' },
    { id: 'chat', label: 'Open chat', icon: ic('chat'), badge: hud.unread, onClick: () => meeting.togglePanel('chat'), testId: 'wbm-chat' },
    {
      id: 'people',
      label: 'Open roster',
      icon: ic('people'),
      // Raised hands and fullscreen alerts are the badge, like the website.
      badge: hud.hands + hud.focusAlerts,
      danger: hud.focusAlerts > 0,
      onClick: () => meeting.togglePanel('roster'),
      testId: 'wbm-people',
    },
    { id: 'videos', label: hud.videosOn ? 'Close student videos' : 'Show student videos', icon: ic('video'), active: hud.videosOn, onClick: () => send({ type: 'toggle-videos' }), testId: 'wbm-videos' },
  ];
  const tail = (
    <>
      <span style={{ flex: 1 }} />
      <button type="button" style={barBtn(false, { background: '#b91c1c', width: 40 })} title="Stop whiteboard sharing" aria-label="Stop whiteboard sharing" data-testid="wbm-stop" onClick={onStop}>
        {ic('stop')}
      </button>
    </>
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <FlyoutBar groups={groups} orient="vertical" side="before" label="Meeting" tail={tail} style={{ height: '100%', width: 54, boxSizing: 'border-box', borderLeft: '1px solid #ffffff1f' }} />
    </div>
  );
}

function App({ session, identity, onSend, onClose, meeting, onLaser }: { session: WhiteboardSession; identity: string; onSend: (ops: Op[]) => void; onClose: () => void; meeting?: WbMeeting; onLaser?: (pts: number[]) => void }) {
  useEffect(() => {
    document.title = 'Whiteboard (students see it live)';
  }, []);
  // Pictures and PDF pages (asset:<id>) come from this class's uploads.
  const assets = meeting?.assets;
  useEffect(() => {
    if (!assets) return;
    setAssetUrlResolver((id) => assets.url(id) ?? '');
    return () => setAssetUrlResolver(null);
  }, [assets]);
  return (
    <div style={{ position: 'fixed', inset: 0, display: 'flex' }}>
      <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
        <WhiteboardBoard session={session} mode="edit" identity={identity} onSend={onSend} onLaser={onLaser} onClose={onClose} hideStop={!!meeting} uploadImage={assets ? (b) => assets.upload(b) : undefined} style={{ position: 'absolute', inset: 0 }} />
      </div>
      {meeting ? <MeetingBar meeting={meeting} onStop={onClose} /> : null}
    </div>
  );
}

const root = createRoot(document.getElementById('root')!);
(window as unknown as { __board: unknown }).__board = {
  mount(session: WhiteboardSession, identity: string, onSend: (ops: Op[]) => void, onClose: () => void, meeting?: WbMeeting, onLaser?: (pts: number[]) => void) {
    root.render(<App session={session} identity={identity} onSend={onSend} onClose={onClose} meeting={meeting} onLaser={onLaser} />);
  },
};
