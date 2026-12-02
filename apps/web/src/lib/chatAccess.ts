/** Who is calling a class chat route (shared by /messages and /chat-file). */
import { prisma } from './db';
import { roomRowCached } from './roomStateCache';
import { resolveRoomAccess } from './auth';

export type AccessCtx = {
  room: { id: string; code: string; status: string; teacherId: string; sessionId: string };
  isTeacher: boolean;
  participantId: string | null;
  myRole: 'TEACHER' | 'STUDENT' | null;
  admitted: boolean;
};

export async function resolveChatAccess(
  req: Request,
  code: string,
  preloaded?: Awaited<ReturnType<typeof prisma.room.findUnique>>,
): Promise<AccessCtx | null> {
  const room = preloaded ?? (await roomRowCached(code));
  if (!room) return null;

  const url = new URL(req.url);
  const forceStudent =
    url.searchParams.get('as') === 'student' ||
    req.headers.get('x-classroom-as') === 'student';
  const access = await resolveRoomAccess(room, { forceStudent });

  if (access.isTeacher) {
    const teacherParticipant = await prisma.participant.findFirst({
      where: { roomId: room.id, role: 'TEACHER', status: 'ADMITTED' },
      select: { id: true },
    });
    return {
      room,
      isTeacher: true,
      participantId: teacherParticipant?.id ?? null,
      myRole: 'TEACHER',
      admitted: true,
    };
  }

  if (
    access.mode === 'student' &&
    access.student &&
    access.student.roomId === room.id &&
    access.student.status !== 'LEFT'
  ) {
    return {
      room,
      isTeacher: false,
      participantId: access.student.id,
      myRole: 'STUDENT',
      admitted: access.student.status === 'ADMITTED',
    };
  }

  return null;
}

