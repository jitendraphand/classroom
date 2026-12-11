'use client';

import { useEffect, useRef, useState } from 'react';
import { useRoomContext } from '@livekit/components-react';
import { ConnectionQuality, ConnectionState, DisconnectReason, RoomEvent, Track, type RemoteParticipant } from 'livekit-client';
import { canReleaseHold, holdBannerText, showHoldFrame, teacherLinkTrouble } from '@/lib/teacherHoldLogic';
import { PULSE_EVERY_MS, PULSE_TOPIC, pulsePayload, pulseStalled, startTicker } from '@/lib/teacherPulse';
import { senderKind } from '@/lib/realtimePackets';
import { useWords } from './meetingMode';

/**
 * Student side of teacher continuity (Part G3, lib/teacherHoldLogic): keeps
 * the last good frame of the teacher's screen or camera, and a calm banner,
 * while the teacher's connection is weak or briefly gone.
 *
 * `frameWanted`: the stage is showing the teacher's screen or camera now (not
 * the whiteboard, which keeps drawing locally and needs only the banner). It
 * is latched when a hold starts, so the stage changing underneath (after the
 * 15 s presence grace) does not remove the frame.
 */
const SNAP_EVERY_MS = 2_000;
const SNAP_MAX_W = 1280;

function teacherParticipants(room: ReturnType<typeof useRoomContext>, ids: Set<string>): RemoteParticipant[] {
  return Array.from(room.remoteParticipants.values()).filter(
    (p) => ids.has(p.identity) || (p.identity.startsWith('teacher_') && !p.identity.endsWith('__screen'))
  );
}

/**
 * The largest visible, playing <video> showing a teacher track (screen share
 * first). Matched by track id: some players set srcObject themselves, so
 * LiveKit's attachedElements does not list every element.
 */
function teacherVideoElement(room: ReturnType<typeof useRoomContext>, ids: Set<string>): HTMLVideoElement | null {
  const weight = new Map<string, number>();
  for (const p of teacherParticipants(room, ids)) {
    for (const pub of p.videoTrackPublications.values()) {
      const id = pub.track?.mediaStreamTrack?.id;
      if (id) weight.set(id, pub.source === Track.Source.ScreenShare ? 4 : 1);
    }
  }
  if (!weight.size || typeof document === 'undefined') return null;
  let best: { el: HTMLVideoElement; score: number } | null = null;
  for (const el of Array.from(document.querySelectorAll('video'))) {
    const src = el.srcObject;
    if (!(src instanceof MediaStream)) continue;
    const id = src.getVideoTracks()[0]?.id;
    const w = id ? weight.get(id) : undefined;
    if (!w) continue;
    if (el.readyState < 2 || !el.videoWidth || !el.offsetWidth) continue;
    const score = el.offsetWidth * el.offsetHeight * w;
    if (!best || score > best.score) best = { el, score };
  }
  return best?.el ?? null;
}

/** Teacher side: the pulse students use to notice a weak teacher link (lib/teacherPulse). */
export function TeacherPulse() {
  const room = useRoomContext();
  useEffect(() => {
    if (!room) return;
    const payload = pulsePayload();
    return startTicker(PULSE_EVERY_MS, () => {
      if (room.state !== ConnectionState.Connected) return;
      void room.localParticipant.publishData(payload, { reliable: false, topic: PULSE_TOPIC }).catch(() => undefined);
    });
  }, [room]);
  return null;
}

export function TeacherHold({ teacherIdentities, frameWanted }: { teacherIdentities: string[]; frameWanted: boolean }) {
  const w = useWords();
  const room = useRoomContext();
  const snapRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef<HTMLCanvasElement | null>(null);
  const frameWantedRef = useRef(frameWanted);
  const [hold, setHold] = useState<{ since: number; frameWanted: boolean } | null>(null);
  const [hasFrame, setHasFrame] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const key = teacherIdentities.join(',');
  if (!hold) frameWantedRef.current = frameWanted;

  useEffect(() => {
    if (!room) return;
    const ids = new Set(key ? key.split(',') : []);
    let wasPresent = false;
    let leftOnPurpose = false;
    let holding: { since: number } | null = null;
    let okSince: number | null = null;
    let lastSnap = 0;
    let pulseSeen = false;
    let pulseAt = 0;

    const snapshot = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const el = teacherVideoElement(room, ids);
      if (!el) return;
      const scale = Math.min(1, SNAP_MAX_W / el.videoWidth);
      const w = Math.max(1, Math.round(el.videoWidth * scale));
      const h = Math.max(1, Math.round(el.videoHeight * scale));
      const c = snapRef.current ?? document.createElement('canvas');
      snapRef.current = c;
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      try {
        c.getContext('2d')?.drawImage(el, 0, 0, w, h);
        setHasFrame(true);
      } catch {
        /* frame not ready */
      }
    };

    const tick = () => {
      const t = Date.now();
      const teachers = teacherParticipants(room, ids);
      const present = teachers.length > 0;
      if (present) {
        wasPresent = true;
        leftOnPurpose = false;
      }
      const trouble = teacherLinkTrouble({
        connected: room.state === ConnectionState.Connected,
        teacherPresent: present,
        teacherWasPresent: wasPresent,
        teacherQualityLost:
          present &&
          (teachers.every((p) => p.connectionQuality === ConnectionQuality.Lost) ||
            pulseStalled({ seen: pulseSeen, lastAt: pulseAt, now: t })),
        teacherLeftOnPurpose: leftOnPurpose,
      });
      if (!holding) {
        if (trouble) {
          holding = { since: t };
          okSince = null;
          setHold({ since: t, frameWanted: frameWantedRef.current });
        } else if (t - lastSnap >= SNAP_EVERY_MS) {
          lastSnap = t;
          snapshot();
        }
        return;
      }
      if (trouble) okSince = null;
      else okSince ??= t;
      const playing = !!teacherVideoElement(room, ids);
      if (canReleaseHold({ trouble, teacherVideoPlaying: playing, okForMs: okSince == null ? 0 : t - okSince })) {
        holding = null;
        okSince = null;
        lastSnap = 0;
        setHold(null);
        return;
      }
      setNow(t);
    };

    const onLeft = (p: RemoteParticipant, reason?: DisconnectReason) => {
      if (!(ids.has(p.identity) || p.identity.startsWith('teacher_'))) return;
      // Leave on purpose: no "reconnecting" story for the students.
      if (reason === DisconnectReason.CLIENT_INITIATED) leftOnPurpose = true;
      tick();
    };
    const onData = (_payload: Uint8Array, p?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      if (topic !== PULSE_TOPIC || senderKind(p?.identity) !== 'teacher') return;
      pulseSeen = true;
      pulseAt = Date.now();
    };
    // Our own reconnect: the teacher's pulses paused for us, not for them.
    const resetPulse = () => {
      pulseAt = Date.now();
    };
    const iv = window.setInterval(tick, 500);
    room.on(RoomEvent.DataReceived, onData);
    room.on(RoomEvent.Reconnected, resetPulse);
    room.on(RoomEvent.ParticipantDisconnected, onLeft);
    room.on(RoomEvent.ConnectionQualityChanged, tick);
    room.on(RoomEvent.ParticipantConnected, tick);
    const onOwnDrop = () => {
      wasPresent = false;
    };
    room.on(RoomEvent.Disconnected, onOwnDrop);
    return () => {
      room.off(RoomEvent.Disconnected, onOwnDrop);
      room.off(RoomEvent.DataReceived, onData);
      room.off(RoomEvent.Reconnected, resetPulse);
      window.clearInterval(iv);
      room.off(RoomEvent.ParticipantDisconnected, onLeft);
      room.off(RoomEvent.ConnectionQualityChanged, tick);
      room.off(RoomEvent.ParticipantConnected, tick);
    };
  }, [room, key]);

  const holdFor = hold ? Math.max(0, now - hold.since) : 0;
  const frame = !!hold && showHoldFrame({ hasFrame, frameWanted: hold.frameWanted, holdForMs: holdFor });

  // Paint the frozen frame into the visible canvas when the hold starts.
  useEffect(() => {
    if (!frame) return;
    const src = snapRef.current;
    const dst = viewRef.current;
    if (!src || !dst) return;
    dst.width = src.width;
    dst.height = src.height;
    dst.getContext('2d')?.drawImage(src, 0, 0);
  }, [frame]);

  if (!hold) return null;
  return (
    <>
      {frame && (
        <div className="pointer-events-none absolute inset-0 z-[35] flex items-center justify-center bg-black" data-testid="teacher-hold-frame" aria-hidden>
          <canvas ref={viewRef} className="h-full w-full object-contain opacity-80" />
        </div>
      )}
      <div
        role="status"
        aria-live="polite"
        data-testid="teacher-hold"
        className="pointer-events-none absolute left-1/2 top-1/2 z-[36] max-w-[min(92vw,30rem)] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-amber-300/40 bg-black/75 px-5 py-3 text-center text-sm font-semibold text-amber-100 backdrop-blur"
      >
        {w(holdBannerText(holdFor))}
      </div>
    </>
  );
}
