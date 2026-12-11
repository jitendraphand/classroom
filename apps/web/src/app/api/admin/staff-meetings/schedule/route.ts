import { prisma } from '@/lib/db';
import { requireAdminApi } from '@/lib/adminGuard';
import { jsonError, jsonOk } from '@/lib/response';
import { appTimeZone } from '@/lib/schoolConfig';
import { activeCampusOptions } from '@/lib/staffJoinServer';
import { adminScheduledMeetings, cleanMeetingCampuses, scheduleStaffMeeting, StaffMeetingError } from '@/lib/staffMeeting';
import { adminMeetingStatus, parseStaffSchedule } from '@/lib/staffScheduleInput';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Admin Timetable tab (Dec 11 Part B): scheduled staff meetings, the teachers
 * allowed to present and the campuses. Schedule privilege.
 */
export async function GET() {
  const { res } = await requireAdminApi('schedule');
  if (res) return res;
  const now = new Date();
  const [rows, presenters, campuses] = await Promise.all([
    adminScheduledMeetings(now),
    prisma.teacher.findMany({
      where: { canStaffMeeting: true, disabled: false },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    }),
    activeCampusOptions(),
  ]);
  return jsonOk({
    timeZone: appTimeZone(),
    presenters,
    campuses,
    meetings: rows.map((r) => ({
      code: r.code,
      title: r.name,
      teacherId: r.teacherId,
      presenter: r.teacher.name,
      scheduledAt: r.scheduledAt!.toISOString(),
      campuses: r.meetingCampuses,
      status: adminMeetingStatus(r, now),
    })),
  });
}

/** Schedule a meeting: {teacherId, date: YYYY-MM-DD, time: HH:MM (school time), title?, campuses: [] = all}. */
export async function POST(req: Request) {
  const { res } = await requireAdminApi('schedule');
  if (res) return res;
  const parsed = parseStaffSchedule(await req.json().catch(() => null), appTimeZone());
  if (!parsed.ok) return jsonError(parsed.error, 400);
  try {
    const campuses = await cleanMeetingCampuses(parsed.value.campuses);
    const room = await scheduleStaffMeeting({ ...parsed.value, campuses });
    return jsonOk({ code: room.code });
  } catch (e) {
    if (e instanceof StaffMeetingError) return jsonError(e.message, e.status);
    console.error(e);
    return jsonError('Could not schedule the meeting', 500);
  }
}
