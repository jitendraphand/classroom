import { prisma } from '@/lib/db';
import { loadCampuses } from '@/lib/campusMaster';
import { setActAsStudent, setStudentCookie } from '@/lib/auth';
import { generateIdentity, generateSessionToken } from '@/lib/codes';
import { admitWaiting } from '@/lib/admission';
import { clientIp, overRateLimit } from '@/lib/rateLimit';
import { ensureRedis, keys } from '@/lib/redis';
import { nudgeRoomState } from '@/lib/roomNudge';
import { jsonError, jsonOk } from '@/lib/response';
import { parseStaffJoin, staffDisplayName } from '@/lib/staffJoin';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * POST { name, campus, code } → a seat in that staff meeting, `{ ok, redirect }`.
 * Joiners get an ordinary class seat (muted, student mic rules); the meeting
 * must be a running staff meeting, never a class.
 */
export async function POST(req: Request) {
  // Wrong-code guessing: 20 tries a minute per address.
  if (await overRateLimit(`join-teacher:${clientIp(req)}`, 20, 60)) {
    return jsonError('Too many tries. Wait a minute and try again.', 429);
  }
  const parsed = parseStaffJoin(await req.json().catch(() => null));
  if (!parsed.ok) return jsonError(parsed.error, 400);
  const { name, campus, code } = parsed.value;

  const campuses = (await loadCampuses()).filter((c) => c.active);
  const camp = campuses.find((c) => c.name === campus);
  if (!camp) return jsonError('Select your campus.', 400);

  const room = await prisma.room.findUnique({ where: { code } });
  if (!room || !room.staffMeeting || room.status === 'ENDED') {
    return jsonError('No staff meeting with this code is running. Check the code with the presenter.', 404);
  }

  const participant = await prisma.participant.create({
    data: {
      roomId: room.id,
      displayName: staffDisplayName(name, camp.label || camp.name),
      role: 'STUDENT',
      status: 'WAITING',
      livekitIdentity: generateIdentity('student', crypto.randomUUID().replace(/-/g, '').slice(0, 16)),
      sessionToken: generateSessionToken(),
      // Same rule as students: join muted; the presenter unmutes or unlocks.
      mutedByTeacher: true,
    },
  });
  const redis = await ensureRedis();
  await redis.sadd(keys.waiting(code), participant.id);
  await admitWaiting(room, { ids: [participant.id] });
  nudgeRoomState(room.code, 'teacher');
  await setStudentCookie(participant.sessionToken);
  await setActAsStudent();
  return jsonOk({ redirect: `/classroom/${room.code}`, code: room.code });
}
