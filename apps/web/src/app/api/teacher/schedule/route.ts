import { displayCampusLabel, displayGradeLabel } from '@/lib/audienceLabels';
import { loadAudienceLabels } from '@/lib/audienceLabelStore';
import { prisma } from '@/lib/db';
import { getTeacherSession } from '@/lib/auth';
import { displayAssignment, formatAudienceOf } from '@/lib/grades';
import { jsonError, jsonOk } from '@/lib/response';
import { isAcademicYearLabel } from '@/lib/academicYear';
import { prismaOccurrenceKeys, pickSessionForOccurrence } from '@/lib/occurrenceRuns';
import { addDays, formatHHMM, localDateOf, opensAt, phaseOf } from '@/lib/schedule';
import { occurrencesForRange } from '@/lib/scheduleService';
import { appTimeZone, earlyWindowMinutes } from '@/lib/schoolConfig';
import { getTeacherAssignments } from '@/lib/teachers';
import { loadMaster } from '@/lib/gradeMaster';
import { teacherGradeChoices } from '@/lib/gradeMasterLogic';

export const dynamic = 'force-dynamic';

/** The signed-in teacher's classes today + next 6 days, with start eligibility. */
export async function GET(req: Request) {
  const teacher = await getTeacherSession();
  if (!teacher) return jsonError('Unauthorized', 401);

  const tz = appTimeZone();
  const early = earlyWindowMinutes();
  const now = new Date();
  const today = localDateOf(now, tz);
  const yearParam = new URL(req.url).searchParams.get('year') || '';
  const year = isAcademicYearLabel(yearParam) ? yearParam : undefined;
  const occs = (await occurrencesForRange(today, addDays(today, 6), tz, year)).filter(
    (o) =>
      o.teacherId === teacher.id ||
      o.originalTeacherId === teacher.id ||
      !!o.mergedFrom?.some((p) => p.originalTeacherId === teacher.id)
  );

  const [sessions, room, assignments, master] = await Promise.all([
    prisma.classSession.findMany({ where: prismaOccurrenceKeys(occs.map((o) => o.key)) }),
    prisma.room.findUnique({ where: { code: teacher.permanentCode } }),
    getTeacherAssignments(teacher.id),
    loadMaster(),
  ]);
  const byKey = new Map(occs.map((o) => [o.key, pickSessionForOccurrence(sessions, o.key)]));
  const otherTeacherIds = [
    ...new Set(
      occs
        .flatMap((o) => [o.teacherId, o.originalTeacherId, ...(o.mergedFrom ?? []).map((p) => p.originalTeacherId)])
        .filter((x): x is string => !!x && x !== teacher.id)
    ),
  ];
  const names = new Map(
    (await prisma.teacher.findMany({ where: { id: { in: otherTeacherIds } }, select: { id: true, name: true } })).map((t) => [t.id, t.name])
  );
  const activeId = room && room.status !== 'ENDED' ? room.classSessionId : null;

  const classes = occs.flatMap((o) => {
    // My class was merged into another teacher's class that day (Dec 3, #89).
    if (o.teacherId !== teacher.id && o.originalTeacherId !== teacher.id) {
      const who = names.get(o.teacherId) ?? 'another teacher';
      return (o.mergedFrom ?? [])
        .filter((p) => p.originalTeacherId === teacher.id)
        .map((p) => ({
          key: p.key,
          date: o.date,
          subject: p.subject,
          audience: formatAudienceOf(p),
          start: o.start.toISOString(),
          end: o.end.toISOString(),
          startLabel: formatHHMM(p.startMinute),
          endLabel: formatHHMM(p.endMinute),
          opensAt: opensAt(o, early).toISOString(),
          phase: phaseOf(o, now, early),
          mine: false,
          substituteFor: null,
          coveredBy: who,
          mergedInto: `${who}'s ${o.subject} class`,
          extra: false,
          note: `${o.subject} ${formatHHMM(o.startMinute)}–${formatHHMM(o.endMinute)} · ${formatAudienceOf(o)}`,
          canStart: false,
          session: null,
        }));
    }
    const s = byKey.get(o.key) ?? null;
    const phase = phaseOf(o, now, early);
    const mine = o.teacherId === teacher.id;
    return [{
      key: o.key,
      date: o.date,
      subject: o.subject,
      audience: formatAudienceOf(o),
      start: o.start.toISOString(),
      end: o.end.toISOString(),
      startLabel: formatHHMM(o.startMinute),
      endLabel: formatHHMM(o.endMinute),
      opensAt: opensAt(o, early).toISOString(),
      phase,
      mine,
      substituteFor: mine && o.originalTeacherId ? names.get(o.originalTeacherId) ?? 'another teacher' : null,
      coveredBy: !mine ? names.get(o.teacherId) ?? 'another teacher' : null,
      extra: o.extra,
      mergedInto: null as string | null,
      note: o.mergedFrom?.length
        ? [o.note, `Also: ${o.mergedFrom.map((p) => `${p.subject} · ${formatAudienceOf(p)}`).join('; ')} (merged)`].filter(Boolean).join(' · ')
        : o.note,
      canStart: mine && (phase === 'open' || (phase === 'past' && !!s?.startedAt && !s.endedAt)),
      session: s
        ? { id: s.id, startedAt: s.startedAt, endedAt: s.endedAt, live: activeId === s.id }
        : null,
    }];
  });

  let active = null;
  if (activeId) {
    const cs = await prisma.classSession.findUnique({ where: { id: activeId } });
    if (cs) {
      active = {
        id: cs.id,
        subject: cs.subject,
        audience: formatAudienceOf(cs),
        adHoc: cs.adHoc,
        code: room!.code,
      };
    }
  } else if (room && room.status !== 'ENDED') {
    active = { id: null, subject: room.name, audience: '', adHoc: true, code: room.code };
  }

  const labels = await loadAudienceLabels().catch(() => undefined);
  return jsonOk({
    timezone: tz,
    earlyMinutes: early,
    now: now.toISOString(),
    today,
    classes,
    active,
    assignments: assignments.map((a) => ({ ...a, label: displayAssignment(a) })),
    /** Ad-hoc start dropdowns: assigned grades, divisions from Grades & divisions (active only). */
    gradeChoices: teacherGradeChoices(assignments, master).map((c) => ({
      ...c,
      campusLabel: displayCampusLabel(c.campus, labels),
      gradeLabel: displayGradeLabel(c.grade, labels),
    })),
    gradesConfigured: master.length > 0,
  });
}
