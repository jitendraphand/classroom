import { prisma } from '@/lib/db';
import { getTeacherSession } from '@/lib/auth';
import { jsonError, jsonOk } from '@/lib/response';
import {
  cleanMeetingCampuses,
  openStaffMeetingOf,
  scheduledMeetingsOf,
  startStaffMeeting,
  StaffMeetingError,
} from '@/lib/staffMeeting';
import { activeCampusOptions } from '@/lib/staffJoinServer';
import { resolveAppUrl } from '@/lib/url';
import { appTimeZone } from '@/lib/schoolConfig';

export const dynamic = 'force-dynamic';

type RoomLike = { code: string; name: string; meetingCampuses: string[]; scheduledAt: Date | null; meetingStartedAt: Date | null };

function view(req: Request, room: RoomLike) {
  const base = resolveAppUrl(req);
  return {
    code: room.code,
    name: room.name,
    campuses: room.meetingCampuses,
    scheduledAt: room.scheduledAt?.toISOString() ?? null,
    startedAt: room.meetingStartedAt?.toISOString() ?? null,
    hostUrl: `${base}/classroom/${room.code}`,
    // No code for joiners (Dec 11): they pick the meeting from their campus's list.
    joinUrl: `${base}/join-teacher`,
  };
}

/** Dashboard: may this teacher present, their running meeting and their scheduled ones. */
export async function GET(req: Request) {
  const teacher = await getTeacherSession();
  if (!teacher) return jsonError('Unauthorized', 401);
  const row = await prisma.teacher.findUnique({ where: { id: teacher.id }, select: { canStaffMeeting: true } });
  const [open, scheduled, campuses] = await Promise.all([
    openStaffMeetingOf(teacher.id),
    scheduledMeetingsOf(teacher.id),
    activeCampusOptions(),
  ]);
  return jsonOk({
    allowed: row?.canStaffMeeting === true,
    meeting: open ? view(req, open) : null,
    scheduled: scheduled.map((r) => view(req, r)),
    campuses,
    timeZone: appTimeZone(),
  });
}

/**
 * Start a meeting. `{code}`: start your scheduled meeting. `{campuses}`:
 * Start now for those campuses ([] or absent = every campus). Allowed
 * teachers only; one running meeting per presenter.
 */
export async function POST(req: Request) {
  const teacher = await getTeacherSession();
  if (!teacher) return jsonError('Unauthorized', 401);
  const body = (await req.json().catch(() => ({}))) as { code?: unknown; campuses?: unknown };
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
  try {
    const room = code
      ? await startStaffMeeting(teacher, { code })
      : await startStaffMeeting(teacher, { campuses: await cleanMeetingCampuses(body.campuses) });
    return jsonOk({ meeting: view(req, room) });
  } catch (e) {
    if (e instanceof StaffMeetingError) return jsonError(e.message, e.status);
    console.error(e);
    return jsonError('Could not start the staff meeting', 500);
  }
}
