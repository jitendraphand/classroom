import { z } from 'zod';
import { getTeacherSession } from '@/lib/auth';
import { jsonError, jsonOk } from '@/lib/response';
import { roomRowCached } from '@/lib/roomStateCache';
import { recordTeacherBeat } from '@/lib/teacherLink';

/**
 * Dec 8: the teacher's class tab reports its media connection every few
 * seconds (lib/teacherLinkLogic), so the admin's "Ongoing classes" card shows
 * Connected / Reconnecting / Away within about two seconds.
 */
const schema = z.object({
  st: z.enum(['connected', 'reconnecting', 'closing']),
  hidden: z.boolean().optional(),
  mobile: z.boolean().optional(),
  ct: z.number().int().nonnegative().optional(),
});

export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const teacher = await getTeacherSession();
  if (!teacher) return jsonError('Unauthorized', 401);
  const code = (await params).code.toUpperCase();
  const room = await roomRowCached(code);
  if (!room || room.teacherId !== teacher.id) return jsonError('Room not found', 404);
  if (room.status === 'ENDED') return jsonError('Class ended', 410);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('Invalid input');
  await recordTeacherBeat(code, room.sessionId, {
    st: parsed.data.st,
    hidden: !!parsed.data.hidden,
    mobile: !!parsed.data.mobile,
    ...(parsed.data.ct != null ? { ct: parsed.data.ct } : {}),
  }, { fromTab: true });
  return jsonOk({ ok: true });
}
