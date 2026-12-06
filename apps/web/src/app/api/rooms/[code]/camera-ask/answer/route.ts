import { z } from 'zod';
import { prisma } from '@/lib/db';
import { resolveRoomAccess } from '@/lib/auth';
import { jsonError, jsonOk } from '@/lib/response';
import { ensureRedis } from '@/lib/redis';
import { livekitRoomName, sendRoomData } from '@/lib/livekit';
import { SIGNAL_TOPIC } from '@/lib/realtimePackets';
import { CAMERA_ANSWERS, cameraAskKey } from '@/lib/cameraAsk';

export const dynamic = 'force-dynamic';

const schema = z.object({ answer: z.enum(CAMERA_ANSWERS as unknown as [string, ...string[]]) });

/** Student: answer the teacher's camera request; the teacher is told (Dec 6, #116). */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  const room = await prisma.room.findUnique({ where: { code }, select: { id: true, code: true, teacherId: true, status: true, sessionId: true } });
  if (!room) return jsonError('Room not found', 404);
  if (room.status === 'ENDED') return jsonError('Class ended', 410);
  const access = await resolveRoomAccess(room, { forceStudent: true });
  if (access.mode !== 'student' || !access.student) return jsonError('Unauthorized', 401);
  const me = access.student;
  if (me.roomId !== room.id || me.role !== 'STUDENT' || me.status !== 'ADMITTED') return jsonError('Not admitted', 403);
  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await req.json());
  } catch {
    return jsonError('Invalid input');
  }
  const redis = await ensureRedis();
  // Only an open request can be answered (once).
  const open = await redis.del(cameraAskKey(room.code, me.id));
  if (!open) return jsonOk({ ok: true, stale: true });
  const teachers = await prisma.participant.findMany({
    where: { roomId: room.id, role: 'TEACHER', status: { not: 'LEFT' } },
    select: { livekitIdentity: true },
  });
  const to = teachers.map((t) => t.livekitIdentity).filter(Boolean);
  if (to.length) {
    await sendRoomData(
      livekitRoomName(room.code, room.sessionId),
      { v: 1, type: 'camera-answer', participantId: me.id, answer: body.answer },
      { topic: SIGNAL_TOPIC, destinationIdentities: to }
    ).catch(() => undefined);
  }
  return jsonOk({ ok: true });
}
