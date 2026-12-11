import { z } from 'zod';
import { prisma } from '@/lib/db';
import { roomController } from '@/lib/coPresenter';
import { jsonError, jsonOk } from '@/lib/response';
import { ensureRedis } from '@/lib/redis';
import { livekitRoomName, sendRoomData } from '@/lib/livekit';
import { SIGNAL_TOPIC } from '@/lib/realtimePackets';
import { ASK_MS, cameraAskKey } from '@/lib/cameraAsk';
import { overRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const schema = z.object({ participantId: z.string().min(1).max(64) });

/**
 * Teacher: ask one student to turn their camera on (Dec 6, #116). The student
 * decides; one open request per student (repeat taps while open do nothing).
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
    select: { id: true, livekitIdentity: true },
  });
  if (!p) return jsonError('Participant not found', 404);
  if (await overRateLimit(`ratelimit:cameraask:${room.code}`, 60, 60)) return jsonError('Too many requests', 429);
  const redis = await ensureRedis();
  const until = Date.now() + ASK_MS;
  const fresh = await redis.set(cameraAskKey(room.code, p.id), String(until), 'PX', ASK_MS + 5000, 'NX');
  if (!fresh) return jsonOk({ ok: true, pending: true });
  await sendRoomData(
    livekitRoomName(room.code, room.sessionId),
    { v: 1, type: 'camera-ask', participantId: p.id, until },
    { topic: SIGNAL_TOPIC, destinationIdentities: [p.livekitIdentity] }
  ).catch(() => undefined);
  return jsonOk({ ok: true, until });
}
