/**
 * Staff meetings (Dec 11). A teacher the admin allowed (Teacher.canStaffMeeting)
 * starts a meeting (or the admin schedules one for them) that other teachers
 * join at /join-teacher: name and campus, then they pick the meeting from the
 * list for that campus (no code to type).
 *
 * A meeting is a Room with staffMeeting=true and its own code: never the
 * teacher's permanent class code, so starting or ending a meeting never touches
 * the teacher's class room, and the class link never changes. It has no
 * ClassSession, so it never counts as a class (attendance, reports, late flags).
 * The host is the room's TEACHER participant; joiners are ordinary seats with
 * the student mic rules.
 */
import { prisma } from '@/lib/db';
import { generateIdentity, generateSessionToken } from '@/lib/codes';
import { allocateUniqueCode, newSessionId } from '@/lib/teacherRoom';
import { loadCampuses } from '@/lib/campusMaster';

export const STAFF_MEETING_NAME = 'Staff meeting';

export class StaffMeetingError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

export { staffJoinPath } from '@/lib/staffJoinPaths';

/** The teacher's running staff meeting (started, not ended), if any. */
export async function openStaffMeetingOf(teacherId: string) {
  return prisma.room.findFirst({
    where: { teacherId, staffMeeting: true, status: { not: 'ENDED' }, meetingStartedAt: { not: null } },
    orderBy: { createdAt: 'desc' },
  });
}

/** Scheduled meetings this teacher presents that have not started (newest 12 h back, oldest first). */
export async function scheduledMeetingsOf(teacherId: string, now = new Date()) {
  return prisma.room.findMany({
    where: {
      teacherId,
      staffMeeting: true,
      status: { not: 'ENDED' },
      meetingStartedAt: null,
      scheduledAt: { gte: new Date(now.getTime() - STALE_SCHEDULE_MS) },
    },
    orderBy: { scheduledAt: 'asc' },
  });
}

/** A scheduled meeting that never started is dropped from lists 12 h after its time. */
export const STALE_SCHEDULE_MS = 12 * 60 * 60 * 1000;

/** Keep only active campus names (canonical); unknown ones are dropped. */
export async function cleanMeetingCampuses(raw: unknown): Promise<string[]> {
  if (!Array.isArray(raw)) return [];
  const active = new Set((await loadCampuses()).filter((c) => c.active).map((c) => c.name));
  return Array.from(new Set(raw.filter((c): c is string => typeof c === 'string').map((c) => c.trim().toUpperCase()))).filter((c) =>
    active.has(c)
  );
}

async function assertMayPresent(teacherId: string) {
  const row = await prisma.teacher.findUnique({ where: { id: teacherId }, select: { canStaffMeeting: true, disabled: true } });
  if (!row || row.disabled || !row.canStaffMeeting) {
    throw new StaffMeetingError('The admin has not allowed you to start staff meetings.', 403);
  }
}

function hostSeat(teacher: { id: string; name: string }, code: string) {
  return {
    displayName: teacher.name,
    role: 'TEACHER' as const,
    status: 'ADMITTED' as const,
    livekitIdentity: generateIdentity('teacher', `${teacher.id}_${code}`),
    sessionToken: generateSessionToken(),
  };
}

/**
 * Start a staff meeting. `code`: start this teacher's scheduled meeting.
 * Otherwise "Start now" with `campuses` ([] = every campus). One running
 * meeting per presenter: Start now while one runs re-enters it; starting a
 * scheduled one while another runs is refused.
 */
export async function startStaffMeeting(teacher: { id: string; name: string }, opts: { code?: string; campuses?: string[] } = {}) {
  await assertMayPresent(teacher.id);
  const open = await openStaffMeetingOf(teacher.id);
  if (opts.code) {
    if (open?.code === opts.code) return open;
    if (open) throw new StaffMeetingError('End the meeting that is running before you start another one.', 409);
    const room = await prisma.room.findFirst({
      where: { code: opts.code, teacherId: teacher.id, staffMeeting: true, status: { not: 'ENDED' } },
    });
    if (!room) throw new StaffMeetingError('This scheduled meeting is not yours or was cancelled.', 404);
    // Compare-and-set: two clicks start it once.
    await prisma.room.updateMany({ where: { id: room.id, meetingStartedAt: null }, data: { meetingStartedAt: new Date() } });
    return (await prisma.room.findUnique({ where: { id: room.id } }))!;
  }
  if (open) return open;
  const code = await allocateUniqueCode();
  return prisma.room.create({
    data: {
      code,
      name: STAFF_MEETING_NAME,
      teacherId: teacher.id,
      staffMeeting: true,
      status: 'WAITING',
      waitingRoomOn: false,
      sessionId: newSessionId(),
      meetingCampuses: opts.campuses ?? [],
      meetingStartedAt: new Date(),
      participants: { create: hostSeat(teacher, code) },
    },
  });
}

async function allowedPresenter(teacherId: string) {
  const teacher = await prisma.teacher.findUnique({ where: { id: teacherId }, select: { id: true, name: true, canStaffMeeting: true, disabled: true } });
  if (!teacher || teacher.disabled || !teacher.canStaffMeeting) {
    throw new StaffMeetingError('Choose a teacher who is allowed to run staff meetings.', 400);
  }
  return teacher;
}

/** Admin (Dec 11): schedule a meeting for an allowed presenter. The code is internal (teachers pick from a list). */
export async function scheduleStaffMeeting(input: { teacherId: string; scheduledAt: Date; campuses: string[]; title?: string }) {
  const teacher = await allowedPresenter(input.teacherId);
  const code = await allocateUniqueCode();
  return prisma.room.create({
    data: {
      code,
      name: input.title?.trim().slice(0, 80) || STAFF_MEETING_NAME,
      teacherId: teacher.id,
      staffMeeting: true,
      status: 'WAITING',
      waitingRoomOn: false,
      sessionId: newSessionId(),
      scheduledAt: input.scheduledAt,
      meetingCampuses: input.campuses,
      participants: { create: hostSeat(teacher, code) },
    },
  });
}

const NOT_CHANGEABLE = 'This meeting has started or was cancelled, so it can no longer be changed.';

/** A scheduled meeting the admin may still change: scheduled, not started, not ended. */
async function changeableMeeting(code: string) {
  const room = await prisma.room.findFirst({
    where: { code, staffMeeting: true, scheduledAt: { not: null }, status: { not: 'ENDED' }, meetingStartedAt: null },
  });
  if (!room) throw new StaffMeetingError(NOT_CHANGEABLE, 409);
  return room;
}

/**
 * Admin: change presenter, time, title or campuses until the meeting starts.
 * The guard is re-checked inside the write (meetingStartedAt still null), so a
 * presenter pressing Start at the same moment wins and the edit is refused.
 */
export async function editScheduledMeeting(code: string, input: { teacherId: string; scheduledAt: Date; campuses: string[]; title?: string }) {
  const room = await changeableMeeting(code);
  const teacher = await allowedPresenter(input.teacherId);
  return prisma.$transaction(async (tx) => {
    const n = await tx.room.updateMany({
      where: { id: room.id, status: { not: 'ENDED' }, meetingStartedAt: null },
      data: {
        teacherId: teacher.id,
        name: input.title?.trim().slice(0, 80) || STAFF_MEETING_NAME,
        scheduledAt: input.scheduledAt,
        meetingCampuses: input.campuses,
      },
    });
    if (n.count !== 1) throw new StaffMeetingError(NOT_CHANGEABLE, 409);
    if (teacher.id !== room.teacherId) {
      // New presenter: the host seat follows (name and identity are per teacher).
      await tx.participant.updateMany({
        where: { roomId: room.id, role: 'TEACHER' },
        data: { displayName: teacher.name, livekitIdentity: generateIdentity('teacher', `${teacher.id}_${room.code}`) },
      });
    }
    return (await tx.room.findUnique({ where: { id: room.id } }))!;
  });
}

/** Admin: cancel a scheduled meeting that has not started. It leaves every list at once. */
export async function cancelScheduledMeeting(code: string) {
  const room = await changeableMeeting(code);
  const n = await prisma.room.updateMany({
    where: { id: room.id, status: { not: 'ENDED' }, meetingStartedAt: null },
    data: { status: 'ENDED', endedAt: new Date() },
  });
  if (n.count !== 1) throw new StaffMeetingError(NOT_CHANGEABLE, 409);
}

/** Admin list: scheduled meetings not ended (stale unstarted ones drop off after 12 h), soonest first. */
export async function adminScheduledMeetings(now = new Date()) {
  return prisma.room.findMany({
    where: {
      staffMeeting: true,
      status: { not: 'ENDED' },
      scheduledAt: { not: null },
      OR: [{ meetingStartedAt: { not: null } }, { scheduledAt: { gte: new Date(now.getTime() - STALE_SCHEDULE_MS) } }],
    },
    orderBy: { scheduledAt: 'asc' },
    take: 200,
    select: {
      code: true,
      name: true,
      scheduledAt: true,
      meetingStartedAt: true,
      meetingCampuses: true,
      teacherId: true,
      teacher: { select: { name: true } },
    },
  });
}
