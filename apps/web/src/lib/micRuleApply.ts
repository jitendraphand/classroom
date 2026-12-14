/**
 * Push every student's microphone permission again after the class mic rule
 * changed, or after a YouTube video opened or closed (Dec 14: own unmute
 * rules pause while a video shows; lib/micRules effectiveMicRule). The push
 * reads the effective rule itself (lib/livekit permissionContext).
 */
import { prisma } from './db';
import { ensureRedis, keys } from './redis';
import { pushStudentPermissions, muteStudentMicTracks } from './livekit';
import { getVisibleSample } from './sample';
import { pushMuteState } from './roomNudge';

export async function applyStudentMicRule(
  room: { id: string; code: string; sessionId: string; coPresenterId?: string | null },
  opts: { muteSelfUnmuted: boolean }
): Promise<void> {
  const code = room.code;
  const students = await prisma.participant.findMany({
    where: { roomId: room.id, role: 'STUDENT', status: 'ADMITTED' },
    select: { id: true, livekitIdentity: true, mutedByTeacher: true },
  });
  const redis = await ensureRedis();
  const mutedIds = new Set(await redis.smembers(keys.muted(code)).catch(() => [] as string[]));
  const { visible } = await getVisibleSample(code);
  const inSample = new Set(visible);
  // Teacher-allowed students keep their microphone under every rule.
  await pushStudentPermissions(
    code,
    students.map((s) => {
      const teacherAllowed = !s.mutedByTeacher && !mutedIds.has(s.id);
      return { identity: s.livekitIdentity, allowMic: teacherAllowed, allowCamera: inSample.has(s.livekitIdentity) || teacherAllowed };
    }),
    { room }
  );
  if (opts.muteSelfUnmuted) {
    // Self-unmuted students lose the microphone with the permission; make
    // sure no published mic stays open. A staff meeting's co-presenter
    // controls their own mic.
    const selfOnly = students
      .filter((s) => (s.mutedByTeacher || mutedIds.has(s.id)) && s.id !== room.coPresenterId)
      .map((s) => s.livekitIdentity);
    await muteStudentMicTracks(code, selfOnly);
    pushMuteState(room.code, room.sessionId, selfOnly, true);
  }
}
