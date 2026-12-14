'use client';

/**
 * Staff meeting gallery (Dec 11 Part 6): everyone in the meeting sees
 * everyone. Presenter first, then the co-presenter, then whoever is speaking,
 * then yourself and the rest by name (lib/meetingGallery). Everyone gets a
 * tile, camera on or off: a camera-off tile shows the name with the same
 * controls row (camera state, mic, chat where allowed).
 *
 * `fill`: the stage while nothing is shared (9 tiles a page, 4 on a phone).
 * `float`: a small draggable panel while a screen or the whiteboard is shown
 * (4 a page, 2 on a phone). Remote cameras are attached with LiveKit's VideoTrack so
 * adaptive stream picks the layer for the tile's size; the class page
 * subscribes only the cameras shown on this page (`onShown`).
 */
import { useRoomContext, VideoTrack, type TrackReference } from '@livekit/components-react';
import { RoomEvent, Track } from 'livekit-client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TileBar } from './TileControls';
import { useFloatDrag, type FloatPos } from './FloatingPanel';
import { cn } from '@/lib/cn';
import { meetingGalleryOrder, galleryPage, galleryPageSize, galleryColumns, type GalleryPerson } from '@/lib/meetingGallery';
import { IconPin } from '@/components/ui/Icons';
import { isStaffVoiceIdentity } from '@/lib/staffTalkLogic';
import { isCoPresenterParticipant } from './participantRoles';
import { useCameraChoice } from './CameraPicker';
import { mirrorSelfView } from '@/lib/cameraChoice';

const SCREEN_SIDECAR_SUFFIX = '__screen';

type Person = GalleryPerson & { local: boolean; trackRef: TrackReference | null };

function useMeetingPeople(teacherIdentities: string[]) {
  const room = useRoomContext();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!room) return;
    const bump = () => setTick((n) => n + 1);
    const evs = [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.TrackPublished,
      RoomEvent.TrackUnpublished,
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.ActiveSpeakersChanged,
      RoomEvent.ParticipantMetadataChanged,
      RoomEvent.ParticipantNameChanged,
    ] as const;
    for (const e of evs) room.on(e, bump);
    return () => {
      for (const e of evs) room.off(e, bump);
    };
  }, [room]);
  void tick;
  const people: Person[] = [];
  let co: string | null = null;
  const speaking: string[] = [];
  if (room) {
    const me = room.localParticipant;
    people.push({ identity: me.identity, name: me.name || 'Me', local: true, trackRef: null });
    if (isCoPresenterParticipant(me)) co = me.identity;
    for (const p of Array.from(room.remoteParticipants.values())) {
      if (p.identity.endsWith(SCREEN_SIDECAR_SUFFIX) || isStaffVoiceIdentity(p.identity)) continue;
      if (isCoPresenterParticipant(p)) co = p.identity;
      const pub = p.getTrackPublication(Track.Source.Camera);
      const trackRef: TrackReference | null =
        pub && !pub.isMuted && pub.track ? { participant: p, publication: pub, source: Track.Source.Camera } : null;
      people.push({ identity: p.identity, name: p.name || p.identity, local: false, trackRef });
    }
    for (const s of room.activeSpeakers) speaking.push(s.identity);
  }
  const ordered = meetingGalleryOrder({
    people,
    presenters: teacherIdentities,
    coPresenter: co,
    speaking,
    self: room?.localParticipant.identity ?? null,
  }) as Person[];
  return { ordered, co };
}

/** LiveKit's VideoTrack: adaptive stream sees the tile's size and picks the layer. */
function RemoteCam({ trackRef }: { trackRef: TrackReference }) {
  return <VideoTrack trackRef={trackRef} className="h-full w-full object-cover" />;
}

function SelfCam({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const mirror = mirrorSelfView(useCameraChoice());
  const track = stream.getVideoTracks().find((t) => t.readyState === 'live') ?? null;
  useEffect(() => {
    const el = ref.current;
    if (!el || !track) return;
    el.srcObject = new MediaStream([track]);
    void el.play().catch(() => {});
    return () => {
      el.srcObject = null;
    };
  }, [track]);
  if (!track) return null;
  return <video ref={ref} className={cn(mirror && 'student-media-mirror', 'h-full w-full object-cover')} autoPlay playsInline muted />;
}

function Tile({
  person,
  role,
  selfStream,
  camOn,
  large,
  pinned = false,
  onTogglePin,
}: {
  person: Person;
  role: string | null;
  selfStream: MediaStream | null;
  camOn: boolean;
  large: boolean;
  /** Dec 14: pinned on this device (a tile on every page). */
  pinned?: boolean;
  onTogglePin?: () => void;
}) {
  const video = person.local ? (camOn && selfStream ? <SelfCam stream={selfStream} /> : null) : person.trackRef ? <RemoteCam trackRef={person.trackRef} /> : null;
  const initial = (person.name.trim()[0] || '?').toUpperCase();
  return (
    <div
      className={cn('meeting-tile', large && 'meeting-tile-lg')}
      data-testid="meeting-tile"
      data-identity={person.identity}
      data-video={video ? '1' : '0'}
      aria-label={`${person.name}${role ? `, ${role}` : ''}${video ? '' : ', camera off'}`}
    >
      {video ?? (
        <div className="meeting-tile-off" data-testid="meeting-tile-off">
          <span className="meeting-tile-initial" aria-hidden>
            {initial}
          </span>
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-2 pb-1 pt-4">
        <span className={cn('tile-name-room block truncate text-2xs font-semibold text-white', large ? 'pr-20' : 'pr-0')} title={person.name}>
          {person.local ? `${person.name} (you)` : person.name}
          {role && <span className="ml-1 font-normal text-white/70">· {role}</span>}
        </span>
      </div>
      <TileBar identity={person.identity} large={large} />
      {onTogglePin && (
        <button
          type="button"
          className={cn('peer-pin-btn', pinned && 'is-pinned')}
          onClick={onTogglePin}
          aria-pressed={pinned}
          aria-label={pinned ? `Unpin ${person.name}` : `Pin ${person.name} (keep on every page)`}
          title={pinned ? 'Unpin' : 'Pin: keep on every page'}
          data-testid="meeting-pin"
        >
          <IconPin size={12} />
        </button>
      )}
    </div>
  );
}

export function MeetingGallery({
  mode,
  teacherIdentities,
  selfStream,
  camOn,
  phone,
  onShown,
}: {
  mode: 'fill' | 'float';
  teacherIdentities: string[];
  selfStream: MediaStream | null;
  camOn: boolean;
  phone: boolean;
  /** Remote identities whose tiles are on screen now (their cameras get subscribed). */
  onShown: (identities: string[]) => void;
}) {
  const { ordered, co } = useMeetingPeople(teacherIdentities);
  const size = galleryPageSize(mode, phone);
  const [page, setPage] = useState(0);
  // Dec 14: pins on this device keep a tile on every page.
  const [pins, setPins] = useState<string[]>([]);
  const togglePin = (id: string) => setPins((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const { shown, page: cur, pages } = galleryPage({ ordered, pinned: pins, size, page });
  const shownKey = shown
    .filter((p) => !p.local)
    .map((p) => p.identity)
    .join(',');
  useEffect(() => {
    onShown(shownKey ? shownKey.split(',') : []);
  }, [shownKey, onShown]);
  useEffect(() => () => onShown([]), [onShown]);

  const teacherSet = useMemo(() => new Set(teacherIdentities), [teacherIdentities]);
  const roleOf = (id: string) => (teacherSet.has(id) ? 'Presenter' : id === co ? 'Co-presenter' : null);

  const paneRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [fillBox, setFillBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = gridRef.current;
    if (mode !== 'fill' || !el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setFillBox((cur) => (cur && cur.w === Math.round(r.width) && cur.h === Math.round(r.height) ? cur : { w: Math.round(r.width), h: Math.round(r.height) }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);
  const defaultPos = useCallback((): FloatPos => ({ x: window.innerWidth - 372, y: window.innerHeight - 320 }), []);
  const { pos, handleProps } = useFloatDrag({ id: 'meeting_gallery', paneRef, defaultPos });

  const pager = pages > 1 && (
    <div className="meeting-pager" data-testid="meeting-pager">
      <button
        type="button"
        className="student-media-btn"
        disabled={cur === 0}
        onClick={() => setPage(cur - 1)}
        aria-label="Previous videos"
        data-testid="meeting-prev"
      >
        ‹
      </button>
      <span className="text-[10px] text-white/70">
        {cur + 1} / {pages}
      </span>
      <button
        type="button"
        className="student-media-btn"
        disabled={cur >= pages - 1}
        onClick={() => setPage(cur + 1)}
        aria-label="Next videos"
        data-testid="meeting-next"
      >
        ›
      </button>
    </div>
  );

  if (mode === 'fill') {
    const cols = galleryColumns(shown.length, phone);
    const rows = Math.max(1, Math.ceil(shown.length / cols));
    // 16:9 tiles as large as the stage allows, centred.
    const GAP = 8;
    const tileW = fillBox
      ? Math.max(80, Math.floor(Math.min((fillBox.w - GAP * (cols - 1)) / cols, ((fillBox.h - GAP * (rows - 1)) / rows) * (16 / 9))))
      : 0;
    return (
      <div className="meeting-gallery-fill" data-testid="meeting-gallery" data-mode="fill">
        <div
          ref={gridRef}
          className="meeting-grid"
          style={tileW ? { gridTemplateColumns: `repeat(${cols}, ${tileW}px)`, gridAutoRows: `${Math.floor((tileW * 9) / 16)}px` } : undefined}
        >
          {shown.map((p) => (
            <Tile key={p.identity} person={p} role={roleOf(p.identity)} selfStream={selfStream} camOn={camOn} large={shown.length <= 4} pinned={pins.includes(p.identity)} onTogglePin={p.local ? undefined : () => togglePin(p.identity)} />
          ))}
        </div>
        {pager}
      </div>
    );
  }

  const style = pos ? { left: pos.x, top: pos.y } : { right: 12, bottom: 88 };
  return (
    <div ref={paneRef} className="student-media-float" style={style} data-testid="meeting-gallery" data-mode="float" aria-label="Videos — drag the top bar to move">
      <div className="student-media-head" {...handleProps} title="Drag to move">
        <span className="student-media-title">
          <span aria-hidden className="mr-1 text-white/40">⠿</span>Videos
        </span>
        {pager}
      </div>
      <div className={cn('meeting-float-grid', phone && 'is-phone')}>
        {shown.map((p) => (
          <Tile key={p.identity} person={p} role={roleOf(p.identity)} selfStream={selfStream} camOn={camOn} large={false} pinned={pins.includes(p.identity)} onTogglePin={p.local ? undefined : () => togglePin(p.identity)} />
        ))}
      </div>
    </div>
  );
}
