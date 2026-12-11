import { z } from 'zod';
import { prisma } from '@/lib/db';
import { roomController } from '@/lib/coPresenter';
import { jsonError, jsonOk } from '@/lib/response';
import { ensureRedis, keys } from '@/lib/redis';
import { livekitRoomName, sendRoomData } from '@/lib/livekit';
import { SIGNAL_TOPIC } from '@/lib/realtimePackets';
import { ASK_MS } from '@/lib/unmuteAsk';
import { overRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const schema = z.object({ participantId: z.string().min(1).max(64) });

/**
 * Teacher: ask one student to unmute (Dec 3, #105). Only for a student whose
 * mic the teacher has already unlocked; the student decides. One open request
 * per student (repeat clicks while it is open do nothing).
 */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  const room = await prisma.room.findUnique({ where: { code }, select: { id: true, code: true, teacherId: true, status: true, sessionId: true, staffMeeting: true, coPresenterId: true } });
  if (!room) return jsonError('Room not found', 404);
  // The owner teacher, or a staff meeting's co-presenter (Dec 11 Part 5).
  if (!(await roomController(room))) return jsonError('Unauthorized', 401);
  if (room.status === 'ENDED') return jsonError('Class ended', 410);
  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await req.json());
  } catch {
    return jsonError('Invalid input');
  }
  const p = await prisma.participant.findFirst({
    where: { id: body.participantId, roomId: room.id, role: 'STUDENT', status: 'ADMITTED' },
    select: { id: true, livekitIdentity: true, mutedByTeacher: true },
  });
  if (!p) return jsonError('Participant not found', 404);
  const redis = await ensureRedis();
  if (p.mutedByTeacher || (await redis.sismember(keys.muted(room.code), p.id)) === 1) {
    return jsonError('Unlock their mic first', 409);
  }
  if (await overRateLimit(`ratelimit:unmuteask:${room.code}`, 60, 60)) return jsonError('Too many requests', 429);
  const key = `unmuteask:${room.code}:${p.id}`;
  const until = Date.now() + ASK_MS;
  const fresh = await redis.set(key, String(until), 'PX', ASK_MS + 5000, 'NX');
  if (!fresh) return jsonOk({ ok: true, pending: true });
  await sendRoomData(
    livekitRoomName(room.code, room.sessionId),
    { v: 1, type: 'unmute-ask', participantId: p.id, until },
    { topic: SIGNAL_TOPIC, destinationIdentities: [p.livekitIdentity] }
  ).catch(() => undefined);
  return jsonOk({ ok: true, until });
}
