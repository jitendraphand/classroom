import { prisma } from '@/lib/db';
import { loadCampuses } from '@/lib/campusMaster';
import { appTimeZone } from '@/lib/schoolConfig';
import { clientIp, overRateLimit } from '@/lib/rateLimit';
import { jsonError, jsonOk } from '@/lib/response';
import { joinListFor } from '@/lib/staffJoin';
import { STALE_SCHEDULE_MS } from '@/lib/staffMeeting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET ?campus=<name> → the staff meetings a teacher of that campus can join
 * (Dec 11, owner's choice: no code). Running meetings (Join) and meetings
 * scheduled for later today (with their time). Public like the join form
 * itself; only the title, presenter and times are shown.
 */
export async function GET(req: Request) {
  if (await overRateLimit(`join-teacher-list:${clientIp(req)}`, 60, 60)) {
    return jsonError('Too many tries. Wait a minute and try again.', 429);
  }
  const campus = (new URL(req.url).searchParams.get('campus') || '').trim().toUpperCase();
  const active = (await loadCampuses()).filter((c) => c.active);
  if (!active.some((c) => c.name === campus)) return jsonError('Select your campus.', 400);
  const now = new Date();
  const rows = await prisma.room.findMany({
    where: {
      staffMeeting: true,
      status: { not: 'ENDED' },
      OR: [{ meetingStartedAt: { not: null } }, { scheduledAt: { gte: new Date(now.getTime() - STALE_SCHEDULE_MS) } }],
    },
    select: {
      code: true,
      name: true,
      meetingCampuses: true,
      scheduledAt: true,
      meetingStartedAt: true,
      teacher: { select: { name: true } },
    },
    take: 200,
  });
  const { running, later } = joinListFor(
    rows.map((r) => ({ ...r, presenter: r.teacher.name })),
    campus,
    now,
    appTimeZone()
  );
  const out = (m: (typeof running)[number], live: boolean) => ({
    id: m.code,
    name: m.name,
    presenter: m.presenter,
    live,
    scheduledAt: m.scheduledAt?.toISOString() ?? null,
  });
  return jsonOk({ meetings: [...running.map((m) => out(m, true)), ...later.map((m) => out(m, false))] });
}
