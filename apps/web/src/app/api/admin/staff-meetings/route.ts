import { prisma } from '@/lib/db';
import { requireAdminApi } from '@/lib/adminGuard';
import { jsonError, jsonOk } from '@/lib/response';
import { endRoom } from '@/lib/teacherRoom';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Admin Live tab (Dec 11): staff meetings running now. Never listed as classes. */
export async function GET() {
  const { res } = await requireAdminApi('monitorLive');
  if (res) return res;
  const rooms = await prisma.room.findMany({
    // Started meetings only: a scheduled one is not running until the presenter starts it.
    where: { staffMeeting: true, status: { not: 'ENDED' }, meetingStartedAt: { not: null } },
    orderBy: { createdAt: 'asc' },
    select: {
      code: true,
      createdAt: true,
      meetingStartedAt: true,
      teacher: { select: { name: true } },
      _count: { select: { participants: { where: { role: 'STUDENT', status: 'ADMITTED' } } } },
    },
  });
  return jsonOk({
    meetings: rooms.map((r) => ({
      code: r.code,
      presenter: r.teacher.name,
      startedAt: (r.meetingStartedAt ?? r.createdAt).toISOString(),
      people: r._count.participants,
    })),
  });
}

/** Admin: end a staff meeting for everyone (same close path as a class). */
export async function POST(req: Request) {
  const { admin, res } = await requireAdminApi('monitorLive');
  if (res) return res;
  const body = (await req.json().catch(() => null)) as { code?: unknown } | null;
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
  const room = code ? await prisma.room.findUnique({ where: { code } }) : null;
  if (!room || !room.staffMeeting || room.status === 'ENDED') return jsonError('This staff meeting is not running.', 404);
  await endRoom(room, { endedBy: 'admin', admin: { id: admin.id, name: admin.name, email: admin.email } });
  return jsonOk({ ok: true });
}
