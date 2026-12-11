import { z } from 'zod';
import { prisma } from '@/lib/db';
import { jsonError, jsonOk } from '@/lib/response';
import { mayChooseCoPresenter, roomController, setCoPresenter, stopSeatShare } from '@/lib/coPresenter';

export const dynamic = 'force-dynamic';

/**
 * Staff meeting co-presenter (Dec 11 Part 5, rules in lib/coPresenter).
 * - `{ participantId }`: make this joiner the one co-presenter (presenter, or
 *   the co-presenter passing the role on). `null` clears it (presenter, or the
 *   co-presenter stepping down).
 * - `{ stopShare: true }`: the presenter stops the co-presenter's screen share.
 */
const schema = z.union([
  z.object({ participantId: z.string().min(1).max(64).nullable() }),
  z.object({ stopShare: z.literal(true) }),
]);

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  const room = await prisma.room.findUnique({ where: { code } });
  if (!room || !room.staffMeeting) return jsonError('Meeting not found', 404);
  if (room.status === 'ENDED') return jsonError('Meeting ended', 410, { ended: true });
  const who = await roomController(room);
  if (!who) return jsonError('Only the presenter or the co-presenter can do this.', 403);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('Invalid input');
  const body = parsed.data;

  if ('stopShare' in body) {
    if (who.by !== 'presenter') return jsonError('Only the presenter can stop the co-presenter’s share.', 403);
    if (!room.coPresenterId) return jsonOk({ ok: true });
    const seat = await prisma.participant.findUnique({ where: { id: room.coPresenterId }, select: { livekitIdentity: true } });
    if (seat) await stopSeatShare(room, seat.livekitIdentity);
    return jsonOk({ ok: true });
  }

  const target = body.participantId;
  const allowed = mayChooseCoPresenter(who, room.coPresenterId, target);
  if (!allowed.ok) return jsonError(allowed.error, 403);
  if (target) {
    const seat = await prisma.participant.findFirst({
      where: { id: target, roomId: room.id, role: 'STUDENT', status: 'ADMITTED' },
      select: { id: true },
    });
    if (!seat) return jsonError('That person is not in the meeting.', 404);
  }
  try {
    const out = await setCoPresenter(room, target);
    return jsonOk({ ok: true, ...out });
  } catch {
    return jsonError('Someone else changed the co-presenter just now. Try again.', 409);
  }
}
