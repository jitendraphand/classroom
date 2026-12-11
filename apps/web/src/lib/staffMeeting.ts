/**
 * Staff meetings (Dec 11). A teacher the admin allowed (Teacher.canStaffMeeting)
 * starts a meeting that other teachers join at /join-teacher with their name,
 * campus and the meeting code.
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

export const STAFF_MEETING_NAME = 'Staff meeting';

export class StaffMeetingError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

/** The join page for a meeting code. */
export function staffJoinPath(code: string): string {
  return `/join-teacher/${code}`;
}

/** The teacher's open staff meeting, if any. */
export async function openStaffMeetingOf(teacherId: string) {
  return prisma.room.findFirst({
    where: { teacherId, staffMeeting: true, status: { not: 'ENDED' } },
    orderBy: { createdAt: 'desc' },
  });
}

/** Start a staff meeting, or return the one this teacher already has open. */
export async function startStaffMeeting(teacher: { id: string; name: string }) {
  const row = await prisma.teacher.findUnique({ where: { id: teacher.id }, select: { canStaffMeeting: true, disabled: true } });
  if (!row || row.disabled || !row.canStaffMeeting) {
    throw new StaffMeetingError('The admin has not allowed you to start staff meetings.', 403);
  }
  const open = await openStaffMeetingOf(teacher.id);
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
      participants: {
        create: {
          displayName: teacher.name,
          role: 'TEACHER',
          status: 'ADMITTED',
          livekitIdentity: generateIdentity('teacher', `${teacher.id}_${code}`),
          sessionToken: generateSessionToken(),
        },
      },
    },
  });
}
