import { z } from 'zod';
import { prisma } from '@/lib/db';
import { roomController } from '@/lib/coPresenter';
import { jsonError, jsonOk } from '@/lib/response';
import { ensureRedis, keys } from '@/lib/redis';
import { MIC_RULES } from '@/lib/micRules';
import { setMicRule } from '@/lib/micRuleStore';
import { pushStudentPermissions, muteStudentMicTracks } from '@/lib/livekit';
import { getVisibleSample } from '@/lib/sample';
import { nudgeRoomState, pushMuteState } from '@/lib/roomNudge';

/**
 * Teacher sets who may switch student microphones on for this class
 * (Dec 1, roster mic settings; rules in lib/micRules). Applied to every
 * student at once. Switching back to "only the teacher" mutes everyone the
 * teacher has not allowed. A new class session starts on the default again.
 */
const schema = z.object({ rule: z.enum(MIC_RULES) });

export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  const room = await prisma.room.findUnique({
    where: { code },
    select: { id: true, code: true, sessionId: true, teacherId: true, status: true, staffMeeting: true, coPresenterId: true },
  });
  if (!room) return jsonError('Room not found', 404);
  // The owner teacher, or a staff meeting's co-presenter (Dec 11 Part 5).
  if (!(await roomController(room))) return jsonError('Unauthorized', 401);
  if (room.status === 'ENDED') return jsonError('Class ended', 410);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('Choose one of: ' + MIC_RULES.join(', '));
  const { rule } = parsed.data;

  await setMicRule(code, room.sessionId, rule);
  const students = await prisma.participant.findMany({
    where: { roomId: room.id, role: 'STUDENT', status: 'ADMITTED' },
    select: { id: true, livekitIdentity: true, mutedByTeacher: true },
  });
  const redis = await ensureRedis();
  const mutedIds = new Set(await redis.smembers(keys.muted(code)).catch(() => [] as string[]));
  const { visible } = await getVisibleSample(code);
  const inSample = new Set(visible);
  // Permissions follow the rule (the push reads it): teacher-allowed students
  // keep their microphone under every rule.
  await pushStudentPermissions(
    code,
    students.map((s) => {
      const teacherAllowed = !s.mutedByTeacher && !mutedIds.has(s.id);
      return { identity: s.livekitIdentity, allowMic: teacherAllowed, allowCamera: inSample.has(s.livekitIdentity) || teacherAllowed };
    }),
    { room }
  );
  if (rule === 'teacher') {
    // Self-unmuted students lose the microphone with the permission; make
    // sure no published mic stays open.
    const selfOnly = students.filter((s) => s.mutedByTeacher || mutedIds.has(s.id)).map((s) => s.livekitIdentity);
    await muteStudentMicTracks(code, selfOnly);
    pushMuteState(room.code, room.sessionId, selfOnly, true);
  }
  nudgeRoomState(room.code, 'all');
  return jsonOk({ ok: true, rule });
}
