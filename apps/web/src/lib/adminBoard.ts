import { prisma } from './db';
import { academicYearForDate, isAcademicYearLabel } from './academicYear';
import { listAcademicYears } from './academicYears';
import { todayTag, type TodayTag } from './capacity';
import { averageStars, presentStars } from './feedbackText';
import { audienceCampuses, displayDivision, formatAudienceOf } from './grades';
import { naturalCompare } from './naturalSort';
import { prismaOccurrenceKeys, pickSessionForOccurrence } from './occurrenceRuns';
import { formatHHMM, localDateOf, localMinuteOf } from './schedule';
import { occurrencesForDate } from './scheduleService';
import { averageAttendance, sessionAttendance } from './sessionStats';
import { appTimeZone, lateGraceMinutes } from './schoolConfig';
import { latestRank } from './rankingService';

function dateKey(d: Date) {
  return d.toISOString().slice(0, 10);
}

export async function adminToday(url: URL) {
  const tz = appTimeZone();
  const now = new Date();
  const today = localDateOf(now, tz);
  const nowMinute = localMinuteOf(now, tz);
  const years = await listAcademicYears();
  const requested = url.searchParams.get('year');
  const year = isAcademicYearLabel(requested || '') ? String(requested) : academicYearForDate(today);
  const occs = (await occurrencesForDate(today, tz)).filter((o) => !year || !o.academicYear || o.academicYear === year);
  const keys = occs.map((o) => o.key);
  const sessions = keys.length
    ? await prisma.classSession.findMany({
        where: prismaOccurrenceKeys(keys),
        select: { id: true, occurrenceKey: true, startedAt: true, endedAt: true, roomId: true },
      })
    : [];
  const byKey = new Map(keys.map((k) => [k, pickSessionForOccurrence(sessions, k)]).filter((e): e is [string, (typeof sessions)[number]] => !!e[1]));
  const sessionIds = sessions.map((s) => s.id);
  const rooms = sessionIds.length
    ? await prisma.room.findMany({
        where: { classSessionId: { in: sessionIds }, status: { in: ['LIVE', 'WAITING'] } },
        select: { code: true, status: true, classSessionId: true },
      })
    : [];
  const roomBySession = new Map(rooms.map((r) => [r.classSessionId, r]));
  const teacherIds = [...new Set(occs.map((o) => o.teacherId))];
  const names = new Map(
    (await prisma.teacher.findMany({ where: { id: { in: teacherIds } }, select: { id: true, name: true } })).map((t) => [t.id, t.name])
  );

  const classes = occs.map((o) => {
    const cs = o.key ? byKey.get(o.key) : undefined;
    const room = cs ? roomBySession.get(cs.id) : undefined;
    const started = !!cs?.startedAt;
    const ended = !!cs?.endedAt;
    const live = !!room && !ended && started;
    const tag: TodayTag = todayTag({
      nowMinute,
      startMinute: o.startMinute,
      endMinute: o.endMinute,
      started,
      ended,
      live,
    });
    return {
      key: o.key,
      subject: o.subject,
      audience: formatAudienceOf(o),
      teacherId: o.teacherId,
      teacherName: names.get(o.teacherId) ?? 'Teacher',
      start: formatHHMM(o.startMinute),
      end: formatHHMM(o.endMinute),
      tag,
      lateMinutes: tag === 'late' ? nowMinute - o.startMinute : 0,
      roomCode: room?.code ?? null,
      sessionId: cs?.id ?? null,
      // Campus sections and sorting on the Today tab (Dec 6, #118).
      startMinute: o.startMinute,
      endMinute: o.endMinute,
      campuses: audienceCampuses(o),
      grade: o.grade,
      divisions: o.allDivisions ? 'all' : [...o.divisions].map(displayDivision).sort(naturalCompare).join(', '),
    };
  });
  const campusRows = await prisma.campus.findMany({ where: { active: true }, select: { name: true, label: true, sortOrder: true } });
  campusRows.sort((a, b) => a.sortOrder - b.sortOrder || naturalCompare(a.name, b.name));
  const campuses = campusRows.map((c) => ({ name: c.name, label: c.label }));
  for (const c of classes.flatMap((r) => r.campuses)) if (!campuses.some((x) => x.name === c)) campuses.push({ name: c, label: c });

  return { today, year, years: years.map((y) => y.label), timezone: tz, campuses, classes };
}

export async function adminPerformance(url: URL) {
  const tz = appTimeZone();
  const today = localDateOf(new Date(), tz);
  const years = await listAcademicYears();
  const requested = url.searchParams.get('year');
  const year = isAcademicYearLabel(requested || '') ? String(requested) : academicYearForDate(today);
  const teacherId = url.searchParams.get('teacherId') || undefined;
  const teachers = await prisma.teacher.findMany({
    where: { deletedAt: null, ...(teacherId ? { id: teacherId } : {}) },
    select: { id: true, name: true, email: true },
    orderBy: { name: 'asc' },
  });
  const sessions = await prisma.classSession.findMany({
    where: { academicYear: year, teacherId: { in: teachers.map((t) => t.id) }, startedAt: { not: null } },
    include: { attendance: { select: { studentId: true, admittedAt: true, connections: true } } },
  });
  const feedback = sessions.length
    ? await prisma.classFeedback.findMany({
        where: { classSessionId: { in: sessions.map((s) => s.id) } },
        select: { classSessionId: true, studentId: true, stars: true },
      })
    : [];
  const grades = [...new Set(sessions.map((s) => s.grade))];
  const pupils = grades.length
    ? await prisma.student.findMany({
        // Not filtered by the raw grade string: "5" and "Grade 5" are the same
        // grade to audienceIncludes (normalised), but not to SQL.
        select: { id: true, campus: true, grade: true, division: true, createdAt: true, deletedAt: true },
      })
    : [];
  const starsBySession = new Map<string, { studentId: string; stars: number }[]>();
  for (const f of feedback) {
    const list = starsBySession.get(f.classSessionId) ?? [];
    list.push(f);
    starsBySession.set(f.classSessionId, list);
  }

  const graceMs = lateGraceMinutes() * 60_000;
  const rows = [];
  for (const t of teachers) {
    const mine = sessions.filter((s) => s.teacherId === t.id);
    // Timetabled classes the teacher opened after start + the student late grace.
    const lateStarts = mine.filter(
      (cs) => cs.startedAt && cs.scheduledStart && cs.startedAt.getTime() - cs.scheduledStart.getTime() > graceMs
    ).length;
    const ratios = mine.map((cs) => {
      return sessionAttendance(cs, pupils).ratio;
    });
    const ratings: number[] = [];
    for (const cs of mine) {
      const present = new Set(cs.attendance.filter((a) => a.admittedAt).map((a) => a.studentId));
      ratings.push(...presentStars(starsBySession.get(cs.id) ?? [], present));
    }
    const rank = await latestRank(t.id, year);
    rows.push({
      teacherId: t.id,
      name: t.name,
      email: t.email,
      classes: mine.length,
      lateStarts,
      averageAttendance: averageAttendance(ratios),
      averageStars: averageStars(ratings),
      rank: rank
        ? { percentile: rank.percentile, weekStart: dateKey(rank.weekStart), eligible: rank.eligible, ratingCount: rank.ratingCount }
        : null,
    });
  }
  return { year, years: years.map((y) => y.label), teachers: rows };
}

export async function adminTeacherSessions(teacherId: string, year: string) {
  const sessions = await prisma.classSession.findMany({
    where: { teacherId, academicYear: year, startedAt: { not: null } },
    orderBy: { sessionDate: 'desc' },
    select: {
      id: true,
      subject: true,
      campus: true,
      campuses: true,
      grade: true,
      divisions: true,
      allDivisions: true,
      sessionDate: true,
      startedAt: true,
      endedAt: true,
    },
  });
  return sessions.map((s) => ({
    id: s.id,
    subject: s.subject,
    audience: formatAudienceOf(s),
    date: dateKey(s.sessionDate),
    startedAt: s.startedAt,
    endedAt: s.endedAt,
  }));
}

/** Admin-only: stars and the written text. Never call this for a teacher. */
export async function adminSessionFeedback(sessionId: string) {
  const rows = await prisma.classFeedback.findMany({
    where: { classSessionId: sessionId },
    orderBy: { createdAt: 'asc' },
    select: {
      stars: true,
      comment: true,
      createdAt: true,
      student: { select: { name: true, rollNumber: true } },
    },
  });
  return rows.map((r) => ({
    studentName: r.student.name,
    rollNumber: r.student.rollNumber,
    stars: r.stars,
    comment: r.comment,
    createdAt: r.createdAt.toISOString(),
  }));
}
