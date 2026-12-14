'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RoomEvent, type Room } from 'livekit-client';
import { roomFetch, getClassroomRole } from '@/lib/classroomClient';
import { STATE_TOPIC, jitterMs, nudgeDelayMs, statePollMs } from '@/lib/pollPolicy';
import { endedByFromPacket, endedByFromUnknown, isClassEndedPacket, noteClassEnded } from '@/lib/classEnded';
import {
  SIGNAL_TOPIC,
  applyDrawReqPush,
  applyHandPush,
  applyDrawAllowPush,
  decodeSignalPacket,
  signalPacketTrusted,
} from '@/lib/realtimePackets';
import { usePageHidden, usePushLive } from '@/hooks/usePollSignals';

/** Teacher-only roster details (school-app students). */
export type RosterInfo = {
  rollNumber?: string | null;
  gradeDivision?: string | null;
  /** School student ID (teacher view only). */
  sid?: string | null;
  late?: boolean;
  onTimetable?: boolean;
  /** The running class is ad hoc (not from the timetable): no timetable wording. */
  adHocClass?: boolean;
  viaSchoolApp?: boolean;
  /** Teacher only: school student id, so two devices count as one student. */
  studentId?: string | null;
};

export type RoomState = {
  code: string;
  name: string;
  /** Dec 11: a staff meeting (meeting words; teachers join at /join-teacher). */
  staffMeeting?: boolean;
  /** Dec 11 Part 5: the staff meeting's one co-presenter (participant id), or null. */
  coPresenterId?: string | null;
  status: string;
  ended?: boolean;
  /** Who ended the class, when known (admin end is surfaced to the teacher). */
  endedBy?: 'teacher' | 'admin';
  public?: boolean;
  maxVisibleVideos: number;
  isTeacher: boolean;
  teacherName: string;
  teacherGender?: 'male' | 'female' | null;
  actingAsStudent?: boolean;
  me: {
    id: string;
    displayName: string;
    role: string;
    status: string;
    /** Signed in through the school app (has a /student home). */
    viaSchoolApp?: boolean;
    livekitIdentity: string;
    mutedByTeacher: boolean;
    /** Dec 11 Part 5: staff meeting co-presenter. */
    coPresenter?: boolean;
    canPublishVideo: boolean;
    /** Student camera is visible to the teacher (not solely because an observer is watching). */
    camForTeacher?: boolean;
    inVisibleSample: boolean;
    /** Camera video wanted now (sample AND teacher panel shown). Missing on old servers. */
    camWanted?: boolean;
    handRaised?: boolean;
    /** Asked to draw on the share (waiting for the teacher). */
    drawRequested?: boolean;
    /** Allowed to draw on the share now. */
    canDraw?: boolean;
    /** Teacher is showing this student's camera to the class. */
    spotlighted?: boolean;
    /** Holding a speaking slot while a mic limit is on. */
    micGranted?: boolean;
    /** May switch the microphone on now: teacher allowed, or the class mic rule allows (Dec 1). */
    micAllowed?: boolean;
    /** Dec 14: own unmute paused while the teacher's YouTube video shows. */
    micHeldForVideo?: boolean;
    /** In the speaking queue (not granted yet). */
    micWaiting?: boolean;
    /** 1-based queue position while waiting to speak. */
    micPosition?: number | null;
  } | null;
  admitted: ({
    focus?: import('@/lib/focusStatus').FocusStatus;
    focusIphone?: boolean;
    /** Teacher view (Dec 10): the mic is blocked on this student's device (issue kind). */
    micBlocked?: import('@/lib/micBlocked').MicBlockKind | null;
    id: string;
    displayName: string;
    role: string;
    livekitIdentity: string;
    mutedByTeacher: boolean;
    /** Dec 11 Part 5: staff meeting co-presenter. */
    coPresenter?: boolean;
    isVisible: boolean;
    /** Teacher only: the student's camera is on (client report, Nov 25). Unmute needs it. */
    camOn?: boolean;
    handRaised?: boolean;
    /** Teacher only: ms epoch the hand went up. */
    handRaisedAt?: number | null;
    /** Teacher only: teacher pinned this student's video. */
    pinned?: boolean;
    pinnedAt?: number | null;
    /** Teacher only: asked to draw on the share, and when. */
    drawRequested?: boolean;
    drawRequestedAt?: number | null;
    /** Allowed to draw now. */
    drawing?: boolean;
    /** Teacher only: heartbeat is late, or LiveKit reports the link lost, but still inside the grace. */
    reconnecting?: boolean;
    /** In the speaking queue. */
    micWaiting?: boolean;
  } & RosterInfo)[];
  /** Students in the class. Students get a trimmed `admitted` (teacher, on-screen students, themselves). */
  admittedStudentCount?: number;
  /** Teacher only: the class session running in this room. */
  classSession?: { subject: string; audience: string; adHoc: boolean } | null;
  /** Class details for the student info button. Null when the room has none. */
  classInfo?: {
    subject: string;
    teacherName: string;
    teacherGender?: 'male' | 'female' | null;
    audience: string;
    scheduledStart: string | null;
    scheduledEnd: string | null;
    classSessionId: string | null;
    academicYear?: string;
  } | null;
  /** Students whose cameras the whole class sees (up to 4, in the teacher's order; Dec 1). */
  spotlights?: { participantId: string; identity: string; name: string }[];
  /** Simultaneous student mics. Missing or 0: no queue, mute works as before. */
  micLimit?: number;
  /** Class mic rule (Dec 1, lib/micRules). */
  micRule?: import('@/lib/micRules').MicRule;
  /** Teacher: students waiting for a speaking slot. */
  micQueue?: { id: string; name: string; source: 'teacher' | 'student'; position: number }[];
  visibleIdentities: string[];
  visibleCount: number;
  raisedHands?: string[];
  stageMode?: 'idle' | 'screen';
  /** Teacher's whiteboard is open (students show it instead of the stage). */
  whiteboard?: boolean;
  /** YouTube watch together (Dec 6): the video and its position as of this answer. */
  youtube?: import('@/lib/youtubeLogic').YtView | null;
  /** Student ink is drawn on the teacher's real desktop (inside the share picture). */
  desktopInk?: boolean;
  /** Teacher's student-video panel shown (cameras on demand). */
  videoPanelOpen?: boolean;
  drawHolder?: import('@/lib/drawLogic').DrawHolder | null;
  /** Every student drawing now (several may draw at once). */
  drawHolders?: import('@/lib/drawLogic').DrawHolder[];
  drawRequestCount?: number;
  /** Public answer: this tab's student seat moved to another device. */
  replaced?: boolean;
  /** Public answer: this tab's student left or was removed. */
  meLeft?: boolean;
  /** Teacher: recent device takeovers (toast). */
  takeovers?: import('@/lib/deviceTakeover').TakeoverNotice[];
  /** Teacher: student-video page (lib/videoPages). `order` = tile order (pins first). */
  videoPage?: { page: number; pages: number; pageSize: number; total: number; order: string[] } | null;
  /** Active hidden admin observers (for StudentMediaPrivacy SFU permissions only). */
  observerIdentities?: string[];
  /** Teacher: a school admin talking in this class (Dec 6, #115). */
  staffTalk?: import('@/lib/staffTalkLogic').TeacherTalkView | null;
  /** Teacher, during a talk: hidden observers that keep the teacher's video. */
  staffObservers?: string[];
  /** Student: the teacher's mic state is not shown right now (private admin talk). */
  teacherMicPrivate?: boolean;
};

/** `{v:1,type:'mute',muted}` from the server → muted flag; anything else → null. */
export function decodeMutePush(decoder: TextDecoder | null, payload: Uint8Array): boolean | null {
  if (!decoder) return null;
  try {
    const msg = JSON.parse(decoder.decode(payload)) as { v?: number; type?: string; muted?: unknown };
    if (msg && msg.v === 1 && msg.type === 'mute' && typeof msg.muted === 'boolean') return msg.muted;
  } catch {
    /* not JSON */
  }
  return null;
}

export function useRoomState(code: string, intervalMs = 2000, room?: Room | null) {
  const [state, setState] = useState<RoomState | null>(null);
  const [error, setError] = useState('');
  const stopped = useRef(false);
  /** One poll at a time. A mutation during that poll schedules a follow-up so an older snapshot cannot overwrite it. */
  const inflight = useRef(false);
  const again = useRef(false);
  const lastFetchAt = useRef(0);
  const mutePush = useRef<{ muted: boolean; at: number } | null>(null);

  const refresh = useCallback(async () => {
    if (stopped.current) return;
    if (inflight.current) {
      again.current = true;
      return;
    }
    inflight.current = true;
    const startedAt = Date.now();
    lastFetchAt.current = startedAt;
    try {
      const res = await roomFetch(code, '/state');
      const data = await res.json();
      if (stopped.current) return;
      if (!res.ok) {
        if (res.status === 410 || data.ended || data.status === 'ENDED') {
          noteClassEnded(code);
          setState((prev) =>
            prev
              ? { ...prev, status: 'ENDED', ended: true, endedBy: endedByFromUnknown(data.endedBy) ?? prev.endedBy }
              : {
                  code,
                  name: data.name || 'Classroom',
                  status: 'ENDED',
                  ended: true,
                  endedBy: endedByFromUnknown(data.endedBy),
                  maxVisibleVideos: 0,
                  isTeacher: false,
                  teacherName: '',
                  me: null,
                  admitted: [],
                  visibleIdentities: [],
                  visibleCount: 0,
                }
          );
          stopped.current = true;
          setError('');
          return;
        }
        setError(data.error || 'Failed to load room');
        return;
      }
      // Seat taken over by another device, or this student left / was removed:
      // stop polling for good (the view shows a static screen).
      if (data.public && (data.replaced || data.meLeft)) {
        setState(data);
        stopped.current = true;
        setError('');
        return;
      }
      if (data.status === 'ENDED' || data.ended) {
        noteClassEnded(code);
        setState({ ...data, status: 'ENDED', ended: true, endedBy: endedByFromUnknown(data.endedBy) });
        stopped.current = true;
        setError('');
        return;
      }
      // A snapshot requested before a mute push must not undo it.
      const push = mutePush.current;
      if (push && startedAt < push.at && data.me) data.me.mutedByTeacher = push.muted;
      setState(data);
      setError('');
    } catch {
      if (!stopped.current) setError('Network error');
    } finally {
      inflight.current = false;
      if (again.current && !stopped.current) {
        again.current = false;
        void refresh();
      }
    }
  }, [code]);

  const hidden = usePageHidden();
  const pushLive = usePushLive(room);

  useEffect(() => {
    stopped.current = false;
    refresh();
  }, [refresh]);

  // Safety-net poll. Fast (intervalMs, students ≤ 2 s) until LiveKit is
  // connected; slower once server "state changed" pushes can arrive.
  useEffect(() => {
    const role = typeof window !== 'undefined' ? getClassroomRole(code) : null;
    const base = statePollMs({ role, hidden, pushLive });
    // Jittered per mount so a whole class does not poll in lock-step.
    const ms = jitterMs(pushLive || hidden ? base : role === 'student' ? Math.max(intervalMs, base) : intervalMs);
    // Tick at a third of the period and skip when a push-driven refresh ran
    // recently, so pushes push the safety poll back instead of adding to it.
    const t = setInterval(() => {
      if (stopped.current) return;
      if (Date.now() - lastFetchAt.current < ms - 250) return;
      void refresh();
    }, Math.max(500, Math.round(ms / 3)));
    return () => clearInterval(t);
  }, [refresh, intervalMs, code, hidden, pushLive]);

  // Coming back to the tab: refresh immediately rather than at the next tick.
  useEffect(() => {
    if (!hidden && !stopped.current) void refresh();
  }, [hidden, refresh]);

  // Server / peer push. Mute and hand/draw-request apply locally (no /state
  // refetch of every student). A generic STATE_TOPIC packet still refetches.
  useEffect(() => {
    if (!room) return;
    const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;
    const onData = (payload: Uint8Array, participant?: { identity?: string }, _k?: unknown, topic?: string) => {
      if (!decoder) return;
      let raw: unknown;
      try {
        raw = JSON.parse(decoder.decode(payload));
      } catch {
        return;
      }
      if (topic === STATE_TOPIC) {
        // Mute + generic "state changed" still come from the server only.
        if (participant?.identity) return;
        const muted = decodeMutePush(decoder, payload);
        if (muted !== null) {
          mutePush.current = { muted, at: Date.now() };
          setState((prev) => (prev?.me ? { ...prev, me: { ...prev.me, mutedByTeacher: muted } } : prev));
          return;
        }
        if (isClassEndedPacket(raw)) {
          noteClassEnded(code);
          stopped.current = true;
          const endedBy = endedByFromPacket(raw);
          setState((prev) =>
            prev
              ? { ...prev, status: 'ENDED', ended: true, ...(endedBy ? { endedBy } : {}) }
              : {
                  code,
                  name: 'Classroom',
                  status: 'ENDED',
                  ended: true,
                  endedBy,
                  maxVisibleVideos: 0,
                  isTeacher: false,
                  teacherName: '',
                  me: null,
                  admitted: [],
                  visibleIdentities: [],
                  visibleCount: 0,
                }
          );
          return;
        }
        if (stopped.current) return;
        // Class-wide nudges carry a spread: students refetch at a random
        // moment within it (the server caches their view per version).
        const wait = nudgeDelayMs(raw, getClassroomRole(code));
        if (wait <= 0) void refresh();
        else setTimeout(() => {
          if (!stopped.current) void refresh();
        }, wait);
        return;
      }
      if (topic !== SIGNAL_TOPIC) return;
      const sig = decodeSignalPacket(raw);
      if (!sig) return;
      setState((prev) => {
        if (!prev) return prev;
        if (!signalPacketTrusted(sig, participant?.identity, prev.me?.id ?? null)) return prev;
        if (sig.type === 'hand') return applyHandPush(prev, sig.participantId, sig.raised);
        if (sig.type === 'draw-allow') return applyDrawAllowPush(prev, sig);
        return applyDrawReqPush(prev, sig.participantId, sig.on);
      });
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room, refresh, code]);

  return { state, error, refresh, stopped: stopped.current };
}
