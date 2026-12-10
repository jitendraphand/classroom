/**
 * Pure helpers for the admin "Ongoing classes" view (no Prisma / Next / LiveKit
 * imports), shared by the server, the admin UI and the unit tests.
 */
import { distinctConnectedStudents } from './connectedStudents';
import type { TeacherDrop, TeacherStatusView } from './teacherLinkLogic';

export type LiveClass = {
  campus?: string;
  campuses?: string[];
  /** Teacher's permanent room code (what the admin joins). */
  code: string;
  /** Current room session id (part of the LiveKit room name). */
  sessionId: string;
  classSessionId: string;
  title: string;
  subject: string;
  /** e.g. "7-A, B" or "8 (all divisions)". */
  gradeDivision: string;
  teacherName: string;
  /** ISO time the teacher actually started the class (not the slot start). */
  startedAt: string;
  /** Students currently connected to the class media room. */
  studentCount: number;
  /** Whether the teacher is connected to the media room right now (null = unknown). */
  teacherConnected: boolean | null;
  /** Dec 8: Connected / Reconnecting / Away since … (lib/teacherLinkLogic); fresh on every request. */
  teacher?: TeacherStatusView;
  /** Times the teacher's connection dropped and came back, newest first (Dec 8 Part D). */
  teacherDrops?: TeacherDrop[];
  /** Where the counts came from: the SFU (live) or attendance records (fallback). */
  countSource: 'livekit' | 'attendance';
};

export type LiveRoomParticipant = {
  identity: string;
  metadata?: string | null;
  /** School student id when known (a second device of the same student). */
  studentId?: string | null;
};

/** Teacher identities are `teacher_…`; metadata role TEACHER is the fallback. */
function isTeacher(p: LiveRoomParticipant) {
  if (p.identity.startsWith('teacher_')) return true;
  if (p.identity.startsWith('student_')) return false;
  try {
    return (p.metadata ? JSON.parse(p.metadata) : {})?.role === 'TEACHER';
  } catch {
    return false;
  }
}

/**
 * Who is in the SFU room. Same distinct-student rule as the teacher roster
 * and attendance: `student_…` identities, one row per studentId when we have
 * it, never the teacher or a hidden admin observer.
 */
export function summarizeRoomParticipants(list: LiveRoomParticipant[]) {
  let teacherConnected = false;
  for (const p of list) {
    if (isTeacher(p)) teacherConnected = true;
  }
  const students = distinctConnectedStudents(list);
  return {
    studentIdentities: students.map((p) => p.identity),
    studentCount: students.length,
    teacherConnected,
  };
}

/**
 * A class is ongoing when its room is open for exactly this class session and
 * the teacher has started it and not ended it (same rule students use to see a
 * class as live).
 */
export function isOngoingClass(
  room: { status: string; classSessionId: string | null },
  cs: { id: string; startedAt: Date | null; endedAt: Date | null }
) {
  return room.status !== 'ENDED' && room.classSessionId === cs.id && !!cs.startedAt && !cs.endedAt;
}

/** Elapsed time as m:ss under an hour (zero-padded mm:ss) and h:mm:ss after. */
export function formatElapsed(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function parseObserverMode(raw: unknown): 'preview' | 'observe' | null {
  return raw === 'preview' || raw === 'observe' ? raw : null;
}

/** Client heartbeat interval while an admin is observing a live class. */
export const OBSERVER_HEARTBEAT_MS = 15_000;
/** Disconnect observer media when the browser tab stays hidden this long. */
export const OBSERVER_HIDDEN_DISCONNECT_MS = 60_000;

/**
 * Dec 10 (Part 4): a class still open whose media room has nobody in it: no
 * student connected and the teacher away (≥20 s, lib/teacherLinkLogic).
 * The admin decides: the card says so and offers End; the class is never
 * ended automatically (a teacher on a bad network may still come back).
 * Only from the media server's own count; an attendance fallback count can
 * lag, so it never marks a room empty.
 */
export type EmptyRoomView = {
  /** When the teacher was last seen (ms epoch), or null when unknown. */
  since: number | null;
  ageMs: number | null;
};

export function emptyRoomView(c: Pick<LiveClass, 'countSource' | 'studentCount' | 'teacher'>): EmptyRoomView | null {
  if (c.countSource !== 'livekit' || c.studentCount !== 0) return null;
  if (!c.teacher || c.teacher.status !== 'away') return null;
  return { since: c.teacher.since, ageMs: c.teacher.ageMs };
}

/** "Room empty — teacher dropped · 12 min". */
export function emptyRoomLabel(v: EmptyRoomView): string {
  const base = 'Room empty — teacher dropped';
  if (v.ageMs == null) return base;
  const min = Math.floor(v.ageMs / 60_000);
  return `${base} · ${min < 1 ? 'under 1 min' : `${min} min`}`;
}
