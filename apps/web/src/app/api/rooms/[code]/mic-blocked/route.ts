import { z } from 'zod';
import { nudgeRoomState } from '@/lib/roomNudge';
import { prisma } from '@/lib/db';
import { resolveRoomAccess } from '@/lib/auth';
import { jsonError, jsonOk } from '@/lib/response';
import { ensureRedis, keys } from '@/lib/redis';
import { studentActionLimited } from '@/lib/rateLimit';
import { MIC_BLOCK_KINDS, encodeMicBlocked, type MicBlockKind } from '@/lib/micBlocked';

/**
 * Dec 10 (Part 2): a student reports that their own microphone is blocked on
 * the device (`kind`), or that it works again (`kind: null`). The teacher
 * reads it from /state (`micBlocked`) and sees a mark on the roster row and
 * the video tile. HTTP rather than LiveKit: students hold no data grants.
 */
const schema = z.object({
  kind: z.enum(MIC_BLOCK_KINDS as unknown as [MicBlockKind, ...MicBlockKind[]]).nullable(),
});

/** Same lifetime as other per-class keys; refreshed on every report. */
const TTL_SECONDS = 60 * 60 * 6;

export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  const url = new URL(req.url);
  const forceStudent =
    url.searchParams.get('as') === 'student' || req.headers.get('x-classroom-as') === 'student';

  const room = await prisma.room.findUnique({ where: { code } });
  if (!room) return jsonError('Room not found', 404);
  if (room.status === 'ENDED') return jsonError('Class ended', 410);

  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await req.json());
  } catch {
    return jsonError('Invalid input');
  }

  const access = await resolveRoomAccess(room, { forceStudent });
  if (access.mode !== 'student' || !access.student) return jsonError('Unauthorized', 401);
  const me = access.student;
  if (me.roomId !== room.id || me.role !== 'STUDENT' || me.status !== 'ADMITTED') {
    return jsonError('Not admitted', 403);
  }
  if (await studentActionLimited('micBlocked', me.id)) return jsonError('Too many updates', 429);

  try {
    const redis = await ensureRedis();
    if (body.kind) {
      await redis.hset(keys.micBlocked(code), me.id, encodeMicBlocked(body.kind, Date.now()));
      await redis.expire(keys.micBlocked(code), TTL_SECONDS);
    } else {
      await redis.hdel(keys.micBlocked(code), me.id);
    }
    nudgeRoomState(room.code, 'teacher');
    return jsonOk({ ok: true, kind: body.kind });
  } catch (e) {
    console.error(e);
    return jsonError('Mic status update failed', 500);
  }
}
