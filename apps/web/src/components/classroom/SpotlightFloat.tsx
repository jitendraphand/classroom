'use client';

import { useEffect, useRef, useState } from 'react';
import { useRoomContext } from '@livekit/components-react';
import { VideoBackdrop } from './FitVideo';
import { TileBar } from './TileControls';
import { RoomEvent, Track } from 'livekit-client';
import { useFloatDrag, type FloatPos } from './FloatingPanel';

/** One spotlighted student's camera tile (Dec 1: up to 4 in one float). */
function SpotlightTile({
  identity,
  name,
  hidden = false,
  videoOff = false,
}: {
  identity: string;
  name: string;
  /** Same drop as the roster: unsubscribe and show nothing until they return. */
  hidden?: boolean;
  /**
   * Data saving (Share / Audio mode, or a page hidden for a while): keep the
   * float with the name, but receive no video (lib/dataSaver spotlightCameraWanted).
   */
  videoOff?: boolean;
}) {
  const room = useRoomContext();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!room) return;
    if (hidden || videoOff) {
      const p = room.remoteParticipants.get(identity);
      if (p) {
        for (const pub of Array.from(p.trackPublications.values())) {
          if (!pub.isSubscribed) continue;
          // Data saving: drop the camera only; the classmate's voice stays.
          if (!hidden && pub.source !== Track.Source.Camera) continue;
          try {
            pub.setSubscribed(false);
          } catch {
            /* the class panel retries while the student stays dropped */
          }
        }
      }
      return;
    }
    const bump = () => setTick((n) => n + 1);
    const subscribe = () => {
      const p = room.remoteParticipants.get(identity);
      const pub = p?.getTrackPublication(Track.Source.Camera);
      if (pub && !pub.isSubscribed) {
        try {
          pub.setSubscribed(true);
        } catch {
          /* privacy sync retries */
        }
      }
      bump();
    };
    subscribe();
    room.on(RoomEvent.TrackPublished, subscribe);
    room.on(RoomEvent.TrackSubscribed, bump);
    room.on(RoomEvent.TrackUnsubscribed, bump);
    room.on(RoomEvent.TrackMuted, bump);
    room.on(RoomEvent.TrackUnmuted, subscribe);
    room.on(RoomEvent.ParticipantConnected, subscribe);
    room.on(RoomEvent.ParticipantDisconnected, bump);
    return () => {
      room.off(RoomEvent.TrackPublished, subscribe);
      room.off(RoomEvent.TrackSubscribed, bump);
      room.off(RoomEvent.TrackUnsubscribed, bump);
      room.off(RoomEvent.TrackMuted, bump);
      room.off(RoomEvent.TrackUnmuted, subscribe);
      room.off(RoomEvent.ParticipantConnected, subscribe);
      room.off(RoomEvent.ParticipantDisconnected, bump);
    };
  }, [room, identity, hidden, videoOff]);

  void tick;
  const participant = hidden ? undefined : room?.remoteParticipants.get(identity);
  const media = videoOff ? null : (participant?.getTrackPublication(Track.Source.Camera)?.track?.mediaStreamTrack ?? null);
  const label = name || participant?.name || 'Student';

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (!media) {
      el.srcObject = null;
      return;
    }
    el.srcObject = new MediaStream([media]);
    void el.play().catch(() => {});
    return () => {
      el.srcObject = null;
    };
  }, [media]);

  if (hidden) return null;

  return (
    <div className="student-media-tile" aria-label={`${label} camera`} data-testid="spotlight-tile">
      {media ? (
        <>
          <VideoBackdrop mediaTrack={media} />
          <video ref={videoRef} className="fit-video-fg pointer-events-none" autoPlay playsInline muted />
        </>
      ) : (
        <div className="flex h-full items-start justify-center px-2 pt-2 text-center text-[10px] text-slate-300">
          {videoOff ? 'Video off to save data' : 'Camera off'}
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-2 pb-1 pt-4">
        <span className="tile-name-room block truncate text-2xs font-semibold text-white" title={label}>{label}</span>
      </div>
      <TileBar identity={identity} />
    </div>
  );
}

/**
 * Spotlighted students (Dec 1: up to 4), shown to the whole class in one
 * draggable float. Each tile follows the roster drop and data saving.
 */
export function SpotlightFloat({
  people,
  videoOff = false,
  isHidden = () => false,
}: {
  people: Array<{ identity: string; name: string }>;
  videoOff?: boolean;
  /** Same drop as the roster: that tile shows nothing until they return. */
  isHidden?: (identity: string) => boolean;
}) {
  const paneRef = useRef<HTMLDivElement | null>(null);
  const defaultPos = (): FloatPos => ({ x: 16, y: 88 });
  const { pos, handleProps } = useFloatDrag({ id: 'spotlight_student', paneRef, defaultPos });
  const shown = people.filter((p) => !isHidden(p.identity));
  if (shown.length === 0) return null;
  const style = pos ? { left: pos.x, top: pos.y, zIndex: 45 } : { left: 16, top: 88, zIndex: 45 };
  const title = shown.length === 1 ? shown[0]!.name : `Spotlight (${shown.length})`;
  return (
    <div ref={paneRef} className="student-media-float" style={style} data-testid="spotlight-float" aria-label={`Spotlight: ${shown.map((p) => p.name).join(', ')}`}>
      <div className="student-media-head" {...handleProps} title="Drag to move">
        <span className="student-media-title">
          <span aria-hidden className="mr-1 text-white/40">
            ⠿
          </span>
          {title}
        </span>
      </div>
      <div className={shown.length > 2 ? 'student-media-row spotlight-grid' : 'student-media-row'}>
        {people.map((p) => (
          <SpotlightTile key={p.identity} identity={p.identity} name={p.name} hidden={isHidden(p.identity)} videoOff={videoOff} />
        ))}
      </div>
    </div>
  );
}
