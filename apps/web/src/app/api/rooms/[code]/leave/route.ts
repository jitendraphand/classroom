import { prisma } from '@/lib/db';
import { nudgeRoomState } from '@/lib/roomNudge';
import { getStudentParticipant, clearStudentCookie, getTeacherSession } from '@/lib/auth';
import { jsonError, jsonOk } from '@/lib/response';
import { ensureRedis, keys } from '@/lib/redis';
import { rotateVisibleSample } from '@/lib/sample';
import { livekitRoomName, removeLiveKitParticipant } from '@/lib/livekit';
import { z } from 'zod';
import { closeParticipantAttendance } from '@/lib/attendanceService';
import { releaseMicSlot } from '@/lib/micSlotService';
import { recordTeacherBeat } from '@/lib/teacherLink';
import { mayRemove, roomController } from '@/lib/coPresenter';

const schema = z.object({
  participantId: z.string().optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  const room = await prisma.room.findUnique({ where: { code } });
  if (!room) return jsonError('Room not found', 404);

  let participantId: string | undefined;
  try {
    const body = await req.json().catch(() => ({}));
    participantId = schema.parse(body).participantId;
  } catch {
    /* empty */
  }

  const teacher = await getTeacherSession();
  const self = await getStudentParticipant();
  const isRoomTeacher = !!teacher && room.teacherId === teacher.id;

  let target = self;

  if (participantId) {
    // Teacher-issued removal. Scoped to STUDENT so a teacher cannot mark the
    // teacher participant (or any non-student) LEFT via this endpoint.
    // Staff meetings (Dec 11 Part 5): the co-presenter may remove people too,
    // but never the presenter (STUDENT seats only) and not themselves.
    const who = isRoomTeacher ? ({ by: 'presenter' } as const) : await roomController(room);
    if (!who || !mayRemove(who, participantId)) return jsonError('Not in room', 403);
    target = await prisma.participant.findFirst({
      where: { id: participantId, roomId: room.id, role: 'STUDENT' },
      include: { room: true },
    });
    if (!target) return jsonError('Participant not found', 404);
  } else if (!self && isRoomTeacher) {
    // Teacher leaving their own class. Previously this resolved to `null` (a
    // teacher has no student session cookie) and returned 403, so the teacher
    // appeared to leave while their participant row stayed ADMITTED.
    target = await prisma.participant.findFirst({
      where: { roomId: room.id, role: 'TEACHER' },
      include: { room: true },
    });
  }

  if (!target || target.roomId !== room.id) return jsonError('Not in room', 403);

  // Teacher-issued (Deny / Remove): this student must wait for the teacher
  // next time, even with direct entry on. A student pressing Leave is not
  // marked, so they can come straight back (lib/admissionLogic directEntryAllowed).
  const removedByTeacher = !!participantId && target.role === 'STUDENT';
  // The co-presenter leaving or removed: the role ends with the seat.
  if (room.staffMeeting && room.coPresenterId === target.id) {
    await prisma.room.updateMany({ where: { id: room.id, coPresenterId: target.id }, data: { coPresenterId: null } });
  }
  await prisma.participant.update({
    where: { id: target.id },
    data: { status: 'LEFT', leftAt: new Date(), ...(removedByTeacher ? { removedByTeacher: true } : {}) },
  });
  if (target.role === 'TEACHER') {
    // Admin card (Dec 8): "Away since …" now, not after the reconnect window.
    await recordTeacherBeat(code, room.sessionId, { st: 'left', hidden: false, mobile: false }).catch(() => undefined);
  }
  if (target.role === 'STUDENT') {
    await closeParticipantAttendance(target).catch((e) => console.error('attendance leave', e));
  }

  const redis = await ensureRedis();
  const cleared = await redis
    .multi()
    .srem(keys.waiting(code), target.id)
    .srem(keys.admitted(code), target.id)
    .srem(keys.muted(code), target.id)
    .srem(keys.hands(code), target.id)
    .hdel(keys.handsAt(code), target.id)
    .srem(keys.visible(code), target.livekitIdentity)
    .exec();
  const wasVisible = Number(cleared?.[5]?.[1] ?? 0) > 0;

  if (self && self.id === target.id) await clearStudentCookie();

  // Cut the media connection too. For a teacher-removed student this is what
  // actually stops them receiving the class; the LEFT status above revokes their
  // admission so /token will not mint them a new LiveKit token.
  if (target.role === 'STUDENT') {
    await removeLiveKitParticipant(livekitRoomName(room.code, room.sessionId), target.livekitIdentity);
  }

  if (target.role === 'STUDENT') {
    // Mic limit: free their slot (or queue place); the next approved waiter gets it.
    await releaseMicSlot(room, target.id, { mute: true }).catch((e) => console.error('mic slot leave', e));
    // Only a student who held a video slot needs a re-page (2,000 students
    // leaving at the bell used to re-read the whole roster 2,000 times).
    if (wasVisible) await rotateVisibleSample(code);
  }

  // The teacher's roster changes; other students' views do not (a removed
  // student is disconnected above, a sample change nudges its own students).
  nudgeRoomState(room.code, target.role === 'TEACHER' ? 'all' : 'teacher');
  return jsonOk({ ok: true });
}
