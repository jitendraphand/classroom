import { prisma } from '@/lib/db';
import { getTeacherSession } from '@/lib/auth';
import { jsonError, jsonOk } from '@/lib/response';
import { openStaffMeetingOf, staffJoinPath, startStaffMeeting, StaffMeetingError } from '@/lib/staffMeeting';
import { resolveAppUrl } from '@/lib/url';

export const dynamic = 'force-dynamic';

function view(req: Request, room: { code: string; name: string }) {
  const base = resolveAppUrl(req);
  return { code: room.code, name: room.name, hostUrl: `${base}/classroom/${room.code}`, joinUrl: `${base}${staffJoinPath(room.code)}` };
}

/** Dashboard: may this teacher start staff meetings, and their open one. */
export async function GET(req: Request) {
  const teacher = await getTeacherSession();
  if (!teacher) return jsonError('Unauthorized', 401);
  const row = await prisma.teacher.findUnique({ where: { id: teacher.id }, select: { canStaffMeeting: true } });
  const open = await openStaffMeetingOf(teacher.id);
  return jsonOk({ allowed: row?.canStaffMeeting === true, meeting: open ? view(req, open) : null });
}

/** Start a staff meeting (or re-enter the open one). Admin-granted teachers only. */
export async function POST(req: Request) {
  const teacher = await getTeacherSession();
  if (!teacher) return jsonError('Unauthorized', 401);
  try {
    const room = await startStaffMeeting(teacher);
    return jsonOk({ meeting: view(req, room) });
  } catch (e) {
    if (e instanceof StaffMeetingError) return jsonError(e.message, e.status);
    console.error(e);
    return jsonError('Could not start the staff meeting', 500);
  }
}
