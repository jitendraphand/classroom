import { z } from 'zod';
import { prisma } from '@/lib/db';
import { roomController } from '@/lib/coPresenter';
import { jsonError, jsonOk } from '@/lib/response';
import { MIC_RULES } from '@/lib/micRules';
import { setMicRule } from '@/lib/micRuleStore';
import { applyStudentMicRule } from '@/lib/micRuleApply';
import { nudgeRoomState } from '@/lib/roomNudge';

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
  // While a YouTube video shows, own unmute rules are paused (Dec 14): the new
  // rule applies when the video closes; the push below already reads that.
  // Switching back to "only the teacher" mutes everyone the teacher has not allowed.
  await applyStudentMicRule(room, { muteSelfUnmuted: rule === 'teacher' });
  nudgeRoomState(room.code, 'all');
  return jsonOk({ ok: true, rule });
}
