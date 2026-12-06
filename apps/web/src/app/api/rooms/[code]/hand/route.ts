import { z } from 'zod';
import { pushSignal } from '@/lib/roomNudge';
import { prisma } from '@/lib/db';
import { resolveRoomAccess, getTeacherSession } from '@/lib/auth';
import { jsonError, jsonOk } from '@/lib/response';
import { studentActionLimited } from '@/lib/rateLimit';
import { ensureRedis, keys } from '@/lib/redis';
import { rotateVisibleSample } from '@/lib/sample';

/**
 * A student raises/lowers their own hand by sending only `raised`; the teacher
 * targets a specific student by also sending `participantId`.
 *
 * This is deliberately a single object with an optional field rather than a
 * `z.union`. zod objects strip unknown keys, so `{ participantId, raised:false }`
 * also validates against a bare `{ raised }` branch, and a union would always
 * resolve to that first branch — silently dropping `participantId` and making
 * the teacher's "lower hand" action fail with a 401.
 */
const schema = z.object({
  raised: z.boolean(),
  /** Present => teacher-issued action against one student in this room. */
  participantId: z.string().min(1).optional(),
});

export const dynamic = 'force-dynamic';

/** Raise / lower, remembering when the hand went up (first raise wins) so the roster orders by it. */
async function setHand(redis: Awaited<ReturnType<typeof ensureRedis>>, code: string, id: string, raised: boolean) {
  if (raised) {
    await redis.multi().sadd(keys.hands(code), id).hsetnx(keys.handsAt(code), id, String(Date.now())).exec();
  } else {
    await redis.multi().srem(keys.hands(code), id).hdel(keys.handsAt(code), id).exec();
  }
  // Dec 6 (#117): a raised hand gets a camera slot on the teacher's panel.
  void rotateVisibleSample(code).catch((e) => console.warn('video page refresh (hand)', code, e instanceof Error ? e.message : e));
}

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  const url = new URL(req.url);
  const forceStudent =
    url.searchParams.get('as') === 'student' ||
    req.headers.get('x-classroom-as') === 'student';

  const room = await prisma.room.findUnique({ where: { code } });
  if (!room) return jsonError('Room not found', 404);
  if (room.status === 'ENDED') return jsonError('Class ended', 410);

  try {
    const body = schema.parse(await req.json());
    const redis = await ensureRedis();

    // Teacher lowering (or raising) a specific student's hand — authorize like
    // mute (getTeacherSession only). Do not fail on access.mode === 'student'
    // from as=student / x-classroom-as headers that roomFetch may send.
    if (body.participantId) {
      const teacher = await getTeacherSession();
      if (!teacher || room.teacherId !== teacher.id) {
        return jsonError('Unauthorized', 401);
      }
      const participant = await prisma.participant.findFirst({
        where: { id: body.participantId, roomId: room.id, role: 'STUDENT' },
        select: { id: true },
      });
      if (!participant) return jsonError('Participant not found', 404);
      await setHand(redis, code, participant.id, body.raised);
      pushSignal(room.code, room.sessionId, { v: 1, type: 'hand', raised: body.raised, participantId: participant.id });
      return jsonOk({ ok: true, raised: body.raised, participantId: participant.id });
    }

    // Student toggles own hand
    const access = await resolveRoomAccess(room, { forceStudent });
    if (access.mode !== 'student' || !access.student) {
      return jsonError('Unauthorized', 401);
    }
    const me = access.student;
    if (me.roomId !== room.id || me.role !== 'STUDENT' || me.status !== 'ADMITTED') {
      return jsonError('Not admitted', 403);
    }

    if (await studentActionLimited('hand', me.id)) {
      return jsonError('Too many hand changes. Wait a moment and try again.', 429);
    }
    await setHand(redis, code, me.id, body.raised);
    pushSignal(room.code, room.sessionId, { v: 1, type: 'hand', raised: body.raised, participantId: me.id });
    return jsonOk({ ok: true, raised: body.raised, participantId: me.id });
  } catch (e) {
    if (e instanceof z.ZodError) return jsonError(e.errors[0]?.message || 'Invalid input');
    console.error(e);
    return jsonError('Hand update failed', 500);
  }
}
