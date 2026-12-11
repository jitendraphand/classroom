import { requireAdminApi } from '@/lib/adminGuard';
import { jsonError, jsonOk } from '@/lib/response';
import { appTimeZone } from '@/lib/schoolConfig';
import { cancelScheduledMeeting, cleanMeetingCampuses, editScheduledMeeting, StaffMeetingError } from '@/lib/staffMeeting';
import { parseStaffSchedule } from '@/lib/staffScheduleInput';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Ctx = { params: Promise<{ code: string }> };

const codeOf = async (ctx: Ctx) => (await ctx.params).code.trim().toUpperCase();

/** Admin: change a scheduled staff meeting until it starts (same body as scheduling). */
export async function PUT(req: Request, ctx: Ctx) {
  const { res } = await requireAdminApi('schedule');
  if (res) return res;
  const parsed = parseStaffSchedule(await req.json().catch(() => null), appTimeZone());
  if (!parsed.ok) return jsonError(parsed.error, 400);
  try {
    const campuses = await cleanMeetingCampuses(parsed.value.campuses);
    await editScheduledMeeting(await codeOf(ctx), { ...parsed.value, campuses });
    return jsonOk({ ok: true });
  } catch (e) {
    if (e instanceof StaffMeetingError) return jsonError(e.message, e.status);
    console.error(e);
    return jsonError('Could not change the meeting', 500);
  }
}

/** Admin: cancel a scheduled staff meeting that has not started. */
export async function DELETE(_req: Request, ctx: Ctx) {
  const { res } = await requireAdminApi('schedule');
  if (res) return res;
  try {
    await cancelScheduledMeeting(await codeOf(ctx));
    return jsonOk({ ok: true });
  } catch (e) {
    if (e instanceof StaffMeetingError) return jsonError(e.message, e.status);
    console.error(e);
    return jsonError('Could not cancel the meeting', 500);
  }
}
