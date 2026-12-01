import { prisma } from '@/lib/db';
import { getTeacherSession } from '@/lib/auth';
import { jsonError, jsonOk } from '@/lib/response';
import { ensureRedis, keys } from '@/lib/redis';
import { nudgeRoomState } from '@/lib/roomNudge';
import { setParticipantCameraAllowed } from '@/lib/livekit';
import { getVisibleSample } from '@/lib/sample';
import { formatSpotlights, parseSpotlights, SPOTLIGHT_FULL, toggleSpotlight } from '@/lib/spotlights';

/** Grant or restore this student's camera publish. Call after the spotlight key is updated. */
async function syncSpotlightCamera(code: string, participantId: string, spotlightOn: boolean) {
  const student = await prisma.participant.findFirst({
    where: { id: participantId, role: 'STUDENT' },
    select: { livekitIdentity: true, mutedByTeacher: true },
  });
  if (!student) return;
  const redis = await ensureRedis();
  const muted = student.mutedByTeacher || (await redis.sismember(keys.muted(code), participantId)) === 1;
  let allowCamera = spotlightOn;
  if (!spotlightOn) {
    const { visible } = await getVisibleSample(code);
    allowCamera = visible.includes(student.livekitIdentity);
  }
  await setParticipantCameraAllowed(code, student.livekitIdentity, allowCamera, !muted);
}

export const dynamic = 'force-dynamic';

/**
 * Teacher spotlights up to MAX_SPOTLIGHTS admitted students (Dec 1): the whole
 * class sees their cameras. {participantId, on} adds / removes one;
 * {participantId: null} clears the spotlight.
 */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const teacher = await getTeacherSession();
  if (!teacher) return jsonError('Unauthorized', 401);
  const code = (await params).code.toUpperCase();
  const room = await prisma.room.findUnique({ where: { code } });
  if (!room || room.teacherId !== teacher.id) return jsonError('Room not found', 404);
  if (room.status === 'ENDED') return jsonError('Class ended', 410);
  const body = (await req.json().catch(() => null)) as { participantId?: unknown; on?: unknown } | null;
  const participantId = body?.participantId;
  const redis = await ensureRedis();
  const cur = parseSpotlights(await redis.get(keys.spotlight(code)));
  if (participantId == null || participantId === '') {
    await redis.del(keys.spotlight(code));
    for (const id of cur) await syncSpotlightCamera(code, id, false);
    nudgeRoomState(code, 'all');
    return jsonOk({ spotlights: [] });
  }
  if (typeof participantId !== 'string') return jsonError('participantId must be a student id or null');
  const on = body?.on !== false;
  if (on) {
    const student = await prisma.participant.findFirst({
      where: { id: participantId, roomId: room.id, role: 'STUDENT', status: 'ADMITTED' },
      select: { id: true },
    });
    if (!student) return jsonError('Student not found', 404);
  }
  const { next, full } = toggleSpotlight(cur, participantId, on);
  if (full) return jsonError(SPOTLIGHT_FULL, 409, { reason: 'spotlight_full' });
  if (next.length) await redis.set(keys.spotlight(code), formatSpotlights(next), 'EX', 12 * 60 * 60);
  else await redis.del(keys.spotlight(code));
  await syncSpotlightCamera(code, participantId, on);
  nudgeRoomState(code, 'all');
  return jsonOk({ spotlights: next });
}
