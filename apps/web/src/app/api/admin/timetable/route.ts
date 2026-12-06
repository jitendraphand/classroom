import { prisma } from '@/lib/db';
import { requireAdminApi } from '@/lib/adminGuard';
import { audienceCampuses, audienceIncludes, formatAudienceOf, normalizeCampus, normalizeDivision, normalizeGrade } from '@/lib/grades';
import { jsonOk } from '@/lib/response';
import { modifyLabel } from '@/lib/overrideRules';
import { addDays, dateOnly, dateValue, formatHHMM, localDateOf } from '@/lib/schedule';
import { appTimeZone } from '@/lib/schoolConfig';

export const dynamic = 'force-dynamic';

/**
 * Weekly timetable for the admin editor, filtered by teacher or grade(-division),
 * plus overrides in the next 60 days (or ?from&to) and the teacher list.
 */
export async function GET(req: Request) {
  const { res } = await requireAdminApi('schedule');
  if (res) return res;
  const url = new URL(req.url);
  const teacherId = url.searchParams.get('teacherId') || undefined;
  const campus = url.searchParams.get('campus') ? normalizeCampus(url.searchParams.get('campus')) : undefined;
  const grade = url.searchParams.get('grade') ? normalizeGrade(url.searchParams.get('grade')) : undefined;
  const division = url.searchParams.get('division') ? normalizeDivision(url.searchParams.get('division')) : undefined;
  const tz = appTimeZone();
  const today = localDateOf(new Date(), tz);
  const from = url.searchParams.get('from') || addDays(today, -7);
  const to = url.searchParams.get('to') || addDays(today, 60);
  const year = url.searchParams.get('year') || '';
  const yearWhere = year ? { academicYear: year } : {};

  const [teachers, slotRows, overrideRows] = await Promise.all([
    prisma.teacher.findMany({
      where: { deletedAt: null },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, disabled: true, assignments: { select: { campus: true, grade: true, division: true } } },
    }),
    prisma.timetableSlot.findMany({
      where: { ...(teacherId ? { teacherId } : {}), ...(campus ? { OR: [{ campus }, { campuses: { has: campus } }] } : {}), ...(grade ? { grade } : {}), ...yearWhere },
      orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }],
    }),
    prisma.scheduleOverride.findMany({
      where: { date: { gte: dateValue(from), lte: dateValue(to) }, ...yearWhere },
      orderBy: [{ date: 'asc' }, { startMinute: 'asc' }],
      include: { slot: true },
    }),
  ]);
  const names = new Map(teachers.map((t) => [t.id, t.name]));
  const slots = slotRows
    .filter((s) => !division || audienceIncludes(s, { campus: s.campus, grade: s.grade, division }))
    .map((s) => ({
      id: s.id,
      teacherId: s.teacherId,
      teacherName: names.get(s.teacherId) ?? '—',
      campus: s.campus,
      campuses: audienceCampuses(s),
      grade: s.grade,
      divisions: s.divisions,
      allDivisions: s.allDivisions,
      audience: formatAudienceOf(s),
      subject: s.subject,
      weekday: s.weekday,
      start: formatHHMM(s.startMinute),
      end: formatHHMM(s.endMinute),
      effectiveFrom: dateOnly(s.effectiveFrom),
      effectiveTo: dateOnly(s.effectiveTo),
      academicYear: s.academicYear,
    }));
  // "Merged into Maths 10:00–10:45 · Asha" for substitution merges (Dec 3, #89).
  const slotById = new Map(slotRows.map((s) => [s.id, s]));
  const extraById = new Map(overrideRows.filter((o) => o.kind === 'EXTRA').map((o) => [o.id, o]));
  const mergedInto = (key: string | null) => {
    if (!key) return null;
    const [kind, id] = key.split(':');
    const t = kind === 'slot' ? slotById.get(id ?? '') : kind === 'extra' ? extraById.get(id ?? '') : undefined;
    if (!t || t.startMinute == null || t.endMinute == null || !t.teacherId) return 'another class';
    return `${t.subject ?? 'Class'} ${formatHHMM(t.startMinute)}–${formatHHMM(t.endMinute)} · ${names.get(t.teacherId) ?? ''}`;
  };
  const overrides = overrideRows.map((o) => ({
    id: o.id,
    mergedInto: mergedInto(o.mergeIntoKey),
    kind: o.kind,
    date: dateOnly(o.date),
    slotId: o.slotId,
    slotLabel: o.slot
      ? `${o.slot.subject} ${formatHHMM(o.slot.startMinute)}–${formatHHMM(o.slot.endMinute)} · ${formatAudienceOf(o.slot)} · ${names.get(o.slot.teacherId) ?? ''}`
      : null,
    teacherId: o.teacherId,
    teacherName: o.teacherId ? names.get(o.teacherId) ?? '—' : null,
    originalTeacherId: o.slot?.teacherId ?? null,
    originalTeacherName: o.slot ? names.get(o.slot.teacherId) ?? null : null,
    label: o.kind === 'MODIFY' ? modifyLabel({ teacherId: o.teacherId, originalTeacherId: o.slot?.teacherId, startMinute: o.startMinute, endMinute: o.endMinute }) : null,
    audience: o.grade
      ? formatAudienceOf({ campus: o.campus ?? o.slot?.campus ?? '', campuses: o.campus ? o.campuses : o.slot?.campuses, grade: o.grade, divisions: o.divisions, allDivisions: o.allDivisions })
      : null,
    subject: o.subject,
    start: o.startMinute != null ? formatHHMM(o.startMinute) : null,
    end: o.endMinute != null ? formatHHMM(o.endMinute) : null,
    note: o.note,
    /** Teacher swap for one day (Dec 6, #126): both halves share it. */
    swapGroup: o.swapGroup ?? null,
    /** Sort keys for the list (Dec 6, #120): time and audience. */
    sortMinute: o.startMinute ?? o.slot?.startMinute ?? null,
    sortCampus: o.campus ?? o.slot?.campus ?? null,
    sortGrade: o.grade ?? o.slot?.grade ?? null,
  }));
  return jsonOk({
    timezone: tz,
    today,
    teachers: teachers.map((t) => ({ id: t.id, name: t.name, disabled: t.disabled, assignments: t.assignments })),
    slots,
    overrides,
    academicYear: year || null,
  });
}
