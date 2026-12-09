'use client';

/**
 * Part J (Dec 9): connection events of this Room for the per-person log
 * (lib/clientLog). Mounted inside <LiveKitRoom>, so a rejoin (new Room)
 * re-attaches. Logs:
 * - connection state, disconnect reason, reconnecting / reconnected;
 * - own connection quality;
 * - ICE / peer-connection state of both transports (checked every 3 s);
 * - mic / camera / screen outcome: published, unpublished, muted, unmuted
 *   (the intent and failures are logged where they happen);
 * - camera / microphone open failures (MediaDevicesError).
 * Renders nothing.
 */
import { useEffect } from 'react';
import { useRoomContext } from '@livekit/components-react';
import { ConnectionQuality, DisconnectReason, RoomEvent, type Participant, type TrackPublication } from 'livekit-client';
import { clog, errorName } from '@/lib/clientLog';

export function ClientTelemetry() {
  const room = useRoomContext();

  useEffect(() => {
    const lp = room.localParticipant;
    const onState = (s: string) => clog('conn', { state: s });
    const onDisc = (r?: DisconnectReason) => clog('disc', { reason: r == null ? 'none' : (DisconnectReason[r] ?? String(r)) });
    const onReconnecting = () => clog('reconn', { phase: 'media' });
    const onSigReconnecting = () => clog('reconn', { phase: 'signal' });
    const onReconnected = () => clog('reconn', { phase: 'done' });
    const onQuality = (q: ConnectionQuality, p: Participant) => {
      if (p.identity === lp.identity) clog('quality', { q });
    };
    const onDevErr = (e: unknown) => clog('gum', { err: errorName(e) });
    room
      .on(RoomEvent.ConnectionStateChanged, onState)
      .on(RoomEvent.Disconnected, onDisc)
      .on(RoomEvent.Reconnecting, onReconnecting)
      .on(RoomEvent.SignalReconnecting, onSigReconnecting)
      .on(RoomEvent.Reconnected, onReconnected)
      .on(RoomEvent.ConnectionQualityChanged, onQuality)
      .on(RoomEvent.MediaDevicesError, onDevErr);

    // Outcome of every mic / camera / screen change, whichever code path made
    // it (the app publishes its own tracks). The intent ('want') is logged
    // where the choice is made (ClassroomRoom); failures where they happen.
    const got = (src: string, on: boolean, how: string) => clog('media', { phase: 'got', dev: src, on, how });
    const onPub = (pub: TrackPublication) => got(pub.source, true, 'publish');
    const onUnpub = (pub: TrackPublication) => got(pub.source, false, 'unpublish');
    const onMuted = (pub: TrackPublication, p: Participant) => {
      if (p.identity === lp.identity) got(pub.source, false, 'mute');
    };
    const onUnmuted = (pub: TrackPublication, p: Participant) => {
      if (p.identity === lp.identity) got(pub.source, true, 'unmute');
    };
    room
      .on(RoomEvent.LocalTrackPublished, onPub)
      .on(RoomEvent.LocalTrackUnpublished, onUnpub)
      .on(RoomEvent.TrackMuted, onMuted)
      .on(RoomEvent.TrackUnmuted, onUnmuted);

    // ICE / peer connection state (not exposed as a Room event): poll cheaply.
    let lastIce = '';
    const ice = setInterval(() => {
      try {
        const pcm = (room as unknown as { engine?: { pcManager?: { publisher?: PcT; subscriber?: PcT } } }).engine?.pcManager;
        if (!pcm) return;
        const s = `${pcm.publisher?.getICEConnectionState?.() ?? '-'}/${pcm.subscriber?.getICEConnectionState?.() ?? '-'}`;
        if (s !== lastIce) {
          lastIce = s;
          const [pub, sub] = s.split('/');
          clog('reconn', { phase: 'ice', pub, sub });
        }
      } catch {
        /* internal API changed: skip */
      }
    }, 3000);

    return () => {
      clearInterval(ice);
      room
        .off(RoomEvent.ConnectionStateChanged, onState)
        .off(RoomEvent.Disconnected, onDisc)
        .off(RoomEvent.Reconnecting, onReconnecting)
        .off(RoomEvent.SignalReconnecting, onSigReconnecting)
        .off(RoomEvent.Reconnected, onReconnected)
        .off(RoomEvent.ConnectionQualityChanged, onQuality)
        .off(RoomEvent.MediaDevicesError, onDevErr);
      room
        .off(RoomEvent.LocalTrackPublished, onPub)
        .off(RoomEvent.LocalTrackUnpublished, onUnpub)
        .off(RoomEvent.TrackMuted, onMuted)
        .off(RoomEvent.TrackUnmuted, onUnmuted);
    };
  }, [room]);

  return null;
}

type PcT = { getICEConnectionState?: () => string };
