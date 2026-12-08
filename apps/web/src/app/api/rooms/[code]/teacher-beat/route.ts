import { z } from 'zod';
import { getTeacherSession } from '@/lib/auth';
import { jsonError, jsonOk } from '@/lib/response';
import { roomRowCached } from '@/lib/roomStateCache';
import { recordTeacherBeat, recordTeacherDrop } from '@/lib/teacherLink';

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
  /** Part D: a drop this tab just recovered from (sent once, with the next beat). */
  drop: z
    .object({
      kind: z.enum(['reconnect', 'rejoin', 'reload']),
      downMs: z.number().int().nonnegative().max(6 * 3600_000),
      reason: z.string().max(40).regex(/^[A-Z_]*$/).optional(),
      hidden: z.boolean().optional(),
      offline: z.boolean().optional(),
      net: z.string().max(16).regex(/^[a-z0-9-]*$/).optional(),
      mobile: z.boolean().optional(),
    })
    .optional(),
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
  if (parsed.data.drop && parsed.data.st !== 'closing') {
    await recordTeacherDrop(code, room.sessionId, parsed.data.drop).catch((e) =>
      console.warn('teacher drop', e instanceof Error ? e.message : e)
    );
  }
  return jsonOk({ ok: true });
}
