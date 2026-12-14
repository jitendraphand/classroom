import { z } from 'zod';
import { prisma } from '@/lib/db';
import { getTeacherSession } from '@/lib/auth';
import { jsonError, jsonOk } from '@/lib/response';
import { overRateLimit } from '@/lib/rateLimit';
import { clearYt, readYt, writeYt } from '@/lib/youtubeServer';
import { clampPos, clampRate, parseYoutubeUrl, ytViewAt } from '@/lib/youtubeLogic';
import { getMicRule } from '@/lib/micRuleStore';
import { applyStudentMicRule } from '@/lib/micRuleApply';

export const dynamic = 'force-dynamic';

/**
 * YouTube "watch together" (Dec 6), teacher only. Students only receive.
 * - `{ action: 'start', url }`: show a video to the class (from the link's start time)
 * - `{ action: 'sync', playing, pos, rate }`: the teacher's player played, paused, seeked
 * - `{ action: 'stop' }`: close it for everyone
 * CSRF/Origin checks are applied by the middleware.
 */
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), url: z.string().min(1).max(500) }),
  z.object({ action: z.literal('sync'), n: z.number().int(), playing: z.boolean(), pos: z.number(), rate: z.number().optional() }),
  z.object({ action: z.literal('stop') }),
]);

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const teacher = await getTeacherSession();
  if (!teacher) return jsonError('Unauthorized', 401);
  const code = (await params).code.toUpperCase();
  const room = await prisma.room.findUnique({
    where: { code },
    select: { id: true, code: true, teacherId: true, status: true, sessionId: true, coPresenterId: true },
  });
  if (!room || room.teacherId !== teacher.id) return jsonError('Room not found', 404);
  if (room.status === 'ENDED') return jsonError('Class ended', 410, { ended: true });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('Invalid input');
  const body = parsed.data;

  // Dec 14: students' own unmute rules pause while a video shows (doubled
  // sound from open mics near speakers); only the teacher's "Let … speak"
  // works. Nothing to do when the class is on "only the teacher" anyway.
  const micsFollowVideo = async (opening: boolean) => {
    if ((await getMicRule(code, room.sessionId)) === 'teacher') return;
    await applyStudentMicRule(room, { muteSelfUnmuted: opening }).catch((e) => console.warn('yt mic hold', e));
  };

  if (body.action === 'stop') {
    const had = await readYt(code, room.sessionId);
    await clearYt(code);
    if (had) await micsFollowVideo(false);
    return jsonOk({ video: null });
  }
  if (body.action === 'start') {
    const link = parseYoutubeUrl(body.url);
    if (!link) return jsonError('Paste a YouTube video link (youtube.com/watch?v=…, youtu.be/…, or a Shorts link).');
    if (await overRateLimit(`ratelimit:yt:${code}`, 30, 300)) return jsonError('Too many videos at once. Wait a few minutes.', 429);
    const prev = await readYt(code, room.sessionId);
    // Dec 14: paused at the start until the teacher's player really plays
    // (its first sync). Before, the class was set playing at once and ran
    // ahead of the teacher by the teacher's own loading time.
    const s = { id: link.id, session: room.sessionId, playing: false, pos: link.start, at: Date.now(), rate: 1, n: (prev?.n ?? 0) + 1, cue: true };
    await writeYt(code, s);
    if (!prev) await micsFollowVideo(true);
    return jsonOk({ video: ytViewAt(s, Date.now()) });
  }
  // sync: only for the video still showing (a late packet from an old one is ignored).
  if (await overRateLimit(`ratelimit:ytsync:${code}`, 240, 60)) return jsonError('Too many updates', 429);
  const cur = await readYt(code, room.sessionId);
  if (!cur || cur.n !== body.n) return jsonOk({ video: ytViewAt(cur, Date.now()), stale: true });
  const { cue: _cue, ...rest } = cur;
  void _cue; // the teacher's player has reported: no longer waiting for it
  const s = { ...rest, playing: body.playing, pos: clampPos(body.pos), rate: clampRate(body.rate ?? cur.rate), at: Date.now() };
  await writeYt(code, s);
  return jsonOk({ video: ytViewAt(s, Date.now()) });
}
