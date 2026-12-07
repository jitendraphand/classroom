import { academicYearForDate, isAcademicYearLabel } from './academicYear';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { prisma } from './db';
import { audienceCampuses, canTeachAudience, formatAudienceOf, MAX_AUDIENCE_INPUT_LENGTH, normalizeGrade, parseCampusList, parseDivisionList } from './grades';
import { getTeacherAssignments } from './teachers';
import { campusUnknownMessage } from './campusMaster';
import {
  WEEKDAYS,
  dateValue,
  formatHHMM,
  isLocalDate,
  localDateOf,
  occurrenceConflicts,
  occurrencesOn,
  parseHHMM,
  slotConflicts,
  slotProblem,
  weekdayOf,
  type Occurrence,
  type OverrideLike,
  type SlotInput,
  type SlotLike,
  mergeProblem,
  slotActiveOn,
} from './schedule';
import { loadSchedule, toSlotLike } from './scheduleService';
import { audienceUnknownMessage, divisionCampusLookup } from './gradeMaster';
import { appTimeZone } from './schoolConfig';
import { effectiveFromForCreate } from './slotEffective';
import { substituteProblem } from './overrideRules';

export class TimetableError extends Error {
  constructor(message: string, public status = 400, public extra?: Record<string, unknown>) {
    super(message);
  }
}

const time = z.string().refine((s) => parseHHMM(s) != null, 'Use HH:MM (24-hour) times');
const optDate = z
  .string()
  .optional()
  .nullable()
  .transform((s) => (s ? s : null))
  .refine((s) => s == null || isLocalDate(s), 'Use YYYY-MM-DD dates');

export const slotBody = z.object({
  teacherId: z.string().min(1),
  /** Primary campus (older clients send only this). */
  campus: z.string().max(MAX_AUDIENCE_INPUT_LENGTH).optional().default(''),
  /** Every campus the slot covers (any combination); wins over `campus`. */
  campuses: z.array(z.string().max(MAX_AUDIENCE_INPUT_LENGTH)).max(20).optional(),
  grade: z.string().min(1).max(MAX_AUDIENCE_INPUT_LENGTH),
  divisions: z.union([z.string().max(200), z.array(z.string().max(MAX_AUDIENCE_INPUT_LENGTH)).max(40)]),
  subject: z.string().trim().min(1).max(80),
  weekday: z.number().int().min(0).max(6),
  /** Create only: several days at once (one weekly slot per day). */
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
  start: time,
  end: time,
  effectiveFrom: optDate,
  effectiveTo: optDate,
  academicYear: z.string().max(16).optional().nullable(),
  /** Admin confirmed a grade-division overlap warning. */
  force: z.boolean().optional(),
});

export type SlotBody = z.infer<typeof slotBody>;

function toInput(b: SlotBody, id?: string): SlotInput {
  const d = parseDivisionList(b.divisions);
  const campuses = parseCampusList(b.campuses?.length ? b.campuses : b.campus);
  return {
    id,
    teacherId: b.teacherId,
    campus: campuses[0] ?? '',
    campuses,
    grade: normalizeGrade(b.grade),
    divisions: d.divisions,
    allDivisions: d.allDivisions,
    subject: b.subject.trim(),
    weekday: b.weekday,
    startMinute: parseHHMM(b.start)!,
    endMinute: parseHHMM(b.end)!,
    effectiveFrom: b.effectiveFrom ?? null,
    effectiveTo: b.effectiveTo ?? null,
    academicYear: b.academicYear && isAcademicYearLabel(b.academicYear) ? b.academicYear : undefined,
  };
}

function describeSlot(s: SlotLike, names: Map<string, string>) {
  return `${WEEKDAYS[s.weekday]} ${formatHHMM(s.startMinute)}–${formatHHMM(s.endMinute)} ${s.subject} (${formatAudienceOf(s)}, ${names.get(s.teacherId) ?? 'teacher'})`;
}

async function teacherNames() {
  const rows = await prisma.teacher.findMany({ select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Same audience as the stored row (editing other fields of a legacy slot stays possible). */
type AudienceRow = { campus: string; campuses?: string[] | null; grade: string; divisions: string[]; allDivisions: boolean };
function sameAudience(a: AudienceRow, b: AudienceRow) {
  return audienceCampuses(a).sort().join() === audienceCampuses(b).sort().join() && a.grade === b.grade && a.allDivisions === b.allDivisions && [...a.divisions].sort().join() === [...b.divisions].sort().join();
}

async function validateSlot(
  input: SlotInput,
  force: boolean,
  existing?: AudienceRow & { teacherId?: string }
) {
  const problem = slotProblem(input);
  if (problem) throw new TimetableError(problem);
  if (!existing || !sameAudience(existing, input)) {
    for (const c of audienceCampuses(input)) {
      const campusUnknown = await campusUnknownMessage(c);
      if (campusUnknown) throw new TimetableError(campusUnknown);
    }
    const unknown = await audienceUnknownMessage(input.grade, input.divisions, input.allDivisions);
    if (unknown) throw new TimetableError(unknown);
  }
  const teacher = await prisma.teacher.findUnique({ where: { id: input.teacherId } });
  if (!teacher || teacher.deletedAt) throw new TimetableError('Teacher not found', 404);
  // Weekly timetable (Nov 29): only the teacher's assigned campus, grade and
  // divisions. One-off extra classes (overrides) may use any audience.
  // Unchanged rows from before this rule are not re-checked.
  if (!existing || !sameAudience(existing, input) || existing.teacherId !== input.teacherId) {
    const assignments = await getTeacherAssignments(teacher.id);
    if (!canTeachAudience(assignments, audienceCampuses(input), input.grade, input.divisions, input.allDivisions, await divisionCampusLookup(input.grade))) {
      throw new TimetableError(
        `${teacher.name} is not assigned to ${formatAudienceOf(input)}. Pick from their assigned campus, grade and divisions (Teachers page), or add it as a one-off extra class.`,
        400,
        { notAssigned: true }
      );
    }
  }
  const sameDay = (await prisma.timetableSlot.findMany({ where: { weekday: input.weekday } })).map(toSlotLike);
  const c = slotConflicts(input, sameDay);
  const names = await teacherNames();
  if (c.teacher.length) {
    throw new TimetableError(
      `${teacher.name} already teaches at that time: ${c.teacher.map((s) => describeSlot(s, names)).join('; ')}`,
      409,
      { conflict: 'teacher' }
    );
  }
  if (c.audience.length && !force) {
    throw new TimetableError(
      `That campus grade-division already has a class at that time: ${c.audience.map((s) => describeSlot(s, names)).join('; ')}`,
      409,
      { conflict: 'audience', canForce: true }
    );
  }
}

function slotData(input: SlotInput) {
  return {
    teacherId: input.teacherId,
    campus: input.campus,
    campuses: audienceCampuses(input),
    grade: input.grade,
    divisions: input.divisions,
    allDivisions: input.allDivisions,
    subject: input.subject,
    weekday: input.weekday,
    startMinute: input.startMinute,
    endMinute: input.endMinute,
    effectiveFrom: input.effectiveFrom ? dateValue(input.effectiveFrom) : null,
    effectiveTo: input.effectiveTo ? dateValue(input.effectiveTo) : null,
    academicYear:
      input.academicYear && isAcademicYearLabel(input.academicYear)
        ? input.academicYear
        : academicYearForDate(input.effectiveFrom || localDateOf(new Date(), appTimeZone())),
  };
}

/**
 * Create one weekly slot, or one per day when `weekdays` lists several
 * (same time, teacher and audience). All days are checked first; nothing is
 * created if any day conflicts, and the error names that day.
 */
export async function createSlot(body: SlotBody) {
  const days = [...new Set(body.weekdays?.length ? body.weekdays : [body.weekday])].sort((a, b) => a - b);
  const from = effectiveFromForCreate(body.effectiveFrom, localDateOf(new Date(), appTimeZone()));
  const inputs = days.map((weekday) => toInput({ ...body, weekday, effectiveFrom: from }));
  for (const input of inputs) {
    try {
      await validateSlot(input, !!body.force);
    } catch (e) {
      if (e instanceof TimetableError && days.length > 1) {
        throw new TimetableError(`${WEEKDAYS[input.weekday]}: ${e.message}`, e.status, e.extra);
      }
      throw e;
    }
  }
  const created = await prisma.$transaction(inputs.map((input) => prisma.timetableSlot.create({ data: slotData(input) })));
  return created.length === 1 ? created[0]! : created;
}

export async function updateSlot(id: string, body: SlotBody) {
  const existing = await prisma.timetableSlot.findUnique({ where: { id } });
  if (!existing) throw new TimetableError('Slot not found', 404);
  const input = toInput(body, id);
  await validateSlot(input, !!body.force, existing);
  return prisma.timetableSlot.update({ where: { id }, data: slotData(input) });
}

export async function deleteSlot(id: string) {
  const existing = await prisma.timetableSlot.findUnique({ where: { id } });
  if (!existing) throw new TimetableError('Slot not found', 404);
  // Overrides cascade; held ClassSessions keep their history (slotId → null).
  await prisma.timetableSlot.delete({ where: { id } });
}

// --------------------------------------------------------------- overrides

export const overrideBody = z.object({
  kind: z.enum(['CANCEL', 'MODIFY', 'EXTRA']),
  date: z.string().refine(isLocalDate, 'Use a YYYY-MM-DD date'),
  slotId: z.string().optional().nullable(),
  teacherId: z.string().optional().nullable(),
  campus: z.string().max(MAX_AUDIENCE_INPUT_LENGTH).optional().nullable(),
  /** Every campus of an extra class / changed audience (any combination); wins over `campus`. */
  campuses: z.array(z.string().max(MAX_AUDIENCE_INPUT_LENGTH)).max(20).optional().nullable(),
  grade: z.string().max(MAX_AUDIENCE_INPUT_LENGTH).optional().nullable(),
  divisions: z.union([z.string().max(200), z.array(z.string().max(MAX_AUDIENCE_INPUT_LENGTH)).max(40)]).optional().nullable(),
  subject: z.string().max(80).optional().nullable(),
  start: z.string().optional().nullable(),
  end: z.string().optional().nullable(),
  note: z.string().max(200).optional().nullable(),
  /** Admin's pick from the year dropdown; defaults from `date`. */
  academicYear: z.string().max(16).optional().nullable(),
  force: z.boolean().optional(),
  /**
   * Merge this class into the substitute's class at the same time (occurrence
   * key from a 409 `canMerge` answer). Same grade; that class must cover the
   * whole time; campuses may differ.
   */
  mergeInto: z.string().max(200).optional().nullable(),
});
export type OverrideBody = z.infer<typeof overrideBody>;

function minuteOrNull(s: string | null | undefined, label: string): number | null {
  if (!s) return null;
  const m = parseHHMM(s);
  if (m == null) throw new TimetableError(`${label}: use HH:MM (24-hour)`);
  return m;
}

function describeOcc(o: Occurrence, names: Map<string, string>) {
  return `${formatHHMM(o.startMinute)}–${formatHHMM(o.endMinute)} ${o.subject} (${formatAudienceOf(o)}, ${names.get(o.teacherId) ?? 'teacher'})`;
}

export async function createOverride(body: OverrideBody) {
  const startMinute = minuteOrNull(body.start, 'Start');
  const endMinute = minuteOrNull(body.end, 'End');
  const div = body.divisions != null && body.divisions !== '' ? parseDivisionList(body.divisions) : null;
  const grade = body.grade ? normalizeGrade(body.grade) : null;
  const campusList = parseCampusList(body.campuses?.length ? body.campuses : body.campus);
  const campusIn = campusList[0] ?? null;
  const subject = body.subject?.trim() || null;
  const teacherId = body.teacherId || null;

  if (teacherId && !(await prisma.teacher.findFirst({ where: { id: teacherId, deletedAt: null } }))) {
    throw new TimetableError('Teacher not found', 404);
  }

  let slot = null;
  if (body.kind !== 'EXTRA') {
    if (!body.slotId) throw new TimetableError('Pick the timetable slot to change');
    slot = await prisma.timetableSlot.findUnique({ where: { id: body.slotId } });
    if (!slot) throw new TimetableError('Slot not found', 404);
    const s = toSlotLike(slot);
    if (s.weekday !== weekdayOf(body.date)) {
      throw new TimetableError(`That slot is on ${WEEKDAYS[s.weekday]}s; ${body.date} is a ${WEEKDAYS[weekdayOf(body.date)]}.`);
    }
    if ((s.effectiveFrom && body.date < s.effectiveFrom) || (s.effectiveTo && body.date > s.effectiveTo)) {
      throw new TimetableError('That slot is not in effect on this date');
    }
    if (body.kind === 'MODIFY' && teacherId === s.teacherId) {
      const original = await prisma.teacher.findUnique({ where: { id: s.teacherId }, select: { name: true } });
      throw new TimetableError(substituteProblem('MODIFY', teacherId, s.teacherId, original?.name)!, 400, { conflict: 'same-teacher' });
    }
  }

  if (body.kind === 'MODIFY') {
    if (!teacherId && startMinute == null && endMinute == null && !subject && !grade) {
      throw new TimetableError('Change at least one thing: substitute teacher, time, subject or audience');
    }
    if (grade && !div) throw new TimetableError('Give the divisions for the changed audience');
  }
  if (body.kind === 'EXTRA') {
    if (!teacherId) throw new TimetableError('Pick the teacher for the extra class');
    if (!campusIn || !grade || !div || (!div.allDivisions && !div.divisions.length)) {
      throw new TimetableError('Give the campus, grade and divisions for the extra class');
    }
    if (startMinute == null || endMinute == null) throw new TimetableError('Give start and end times');
    if (!subject) throw new TimetableError('Give a subject');
  }
  // A changed audience keeps the slot's campus unless another is given.
  const campus = body.kind === 'CANCEL' || !grade ? null : campusIn ?? slot?.campus ?? null;
  const campuses = !campus ? [] : campusIn ? campusList : slot ? audienceCampuses(slot) : [campus];
  for (const c of campuses) {
    const campusUnknown = await campusUnknownMessage(c);
    if (campusUnknown) throw new TimetableError(campusUnknown);
  }
  if (body.kind !== 'CANCEL' && grade && div) {
    const unknown = await audienceUnknownMessage(grade, div.divisions, div.allDivisions);
    if (unknown) throw new TimetableError(unknown);
  }
  const effStart = startMinute ?? slot?.startMinute ?? 0;
  const effEnd = endMinute ?? slot?.endMinute ?? 0;
  if (body.kind !== 'CANCEL' && !(effStart < effEnd && effEnd <= 1440)) {
    throw new TimetableError('End time must be after start time');
  }

  const data = {
    kind: body.kind,
    date: dateValue(body.date),
    slotId: body.kind === 'EXTRA' ? null : body.slotId!,
    teacherId: body.kind === 'CANCEL' ? null : teacherId,
    campus,
    campuses,
    grade: body.kind === 'CANCEL' ? null : grade,
    divisions: body.kind === 'CANCEL' ? [] : div?.divisions ?? [],
    allDivisions: body.kind === 'CANCEL' ? false : div?.allDivisions ?? false,
    subject: body.kind === 'CANCEL' ? null : subject,
    startMinute: body.kind === 'CANCEL' ? null : startMinute,
    endMinute: body.kind === 'CANCEL' ? null : endMinute,
    note: body.note?.trim() || null,
    mergeIntoKey: null as string | null,
    academicYear:
      body.academicYear && isAcademicYearLabel(body.academicYear)
        ? body.academicYear
        : slot?.academicYear || academicYearForDate(body.date),
  };

  if (body.mergeInto) {
    if (body.kind === 'CANCEL') throw new TimetableError('A cancelled class cannot be merged');
    if (!teacherId) throw new TimetableError('Pick the teacher whose class this one joins');
    const { slots, overrides } = await loadSchedule(body.date, body.date);
    const candidate: OverrideLike = { ...data, id: '__candidate__', date: body.date, kind: body.kind };
    const others = overrides.filter((o) => !(data.slotId && o.slotId === data.slotId && o.kind !== 'EXTRA'));
    const occs = occurrencesOn(body.date, slots, [...others, candidate], appTimeZone());
    const partKey = body.kind === 'EXTRA' ? 'extra:__candidate__' : `slot:${data.slotId}:${body.date}`;
    const part = occs.find((o) => o.key === partKey);
    const target = occs.find((o) => o.key === body.mergeInto);
    if (!part) throw new TimetableError('That class is not on the timetable that day');
    const problem =
      target && target.teacherId !== teacherId
        ? 'That class belongs to another teacher. Pick its teacher as the substitute.'
        : target?.overrideId && others.some((o) => o.id === target.overrideId && o.mergeIntoKey)
          ? 'That class is itself merged into another class.'
          : mergeProblem(part, target);
    if (problem) throw new TimetableError(problem, 409, { conflict: 'merge' });
    data.mergeIntoKey = target!.key;
  }

  // Conflict check on that date with the change applied (a merge has none: it joins the class).
  if (body.kind !== 'CANCEL' && !data.mergeIntoKey) {
    const { slots, overrides } = await loadSchedule(body.date, body.date);
    const candidate: OverrideLike = { ...data, id: '__candidate__', date: body.date, kind: body.kind };
    const others = overrides.filter((o) => !(data.slotId && o.slotId === data.slotId && o.kind !== 'EXTRA'));
    const occs = occurrencesOn(body.date, slots, [...others, candidate], appTimeZone());
    const changedKey = body.kind === 'EXTRA' ? 'extra:__candidate__' : `slot:${data.slotId}:${body.date}`;
    const c = occurrenceConflicts(occs);
    const involves = (pair: [Occurrence, Occurrence]) => pair.some((o) => o.key === changedKey);
    const names = await teacherNames();
    const t = c.teacher.filter(involves);
    if (t.length) {
      const other = t[0]!.find((o) => o.key !== changedKey)!;
      const who = names.get(other.teacherId) ?? 'The teacher';
      const what = body.kind === 'MODIFY' && teacherId ? `${who} (the substitute) is not free` : `${who} is not free`;
      // Same grade and their class covers the whole time: offer to merge (Dec 3, #89).
      const changed = t[0]!.find((o) => o.key === changedKey)!;
      const mergedAway = other.overrideId && others.some((o) => o.id === other.overrideId && o.mergeIntoKey);
      if (!mergedAway && !mergeProblem(changed, other)) {
        throw new TimetableError(
          `${what} on ${body.date} ${formatHHMM(effStart)}–${formatHHMM(effEnd)}: already teaching ${describeOcc(other, names)}. ` +
            `Merge this class into it? Both groups then join ${who}'s class.`,
          409,
          { conflict: 'teacher', canMerge: true, mergeInto: other.key, mergeLabel: describeOcc(other, names) }
        );
      }
      // Say why no merge is offered (Dec 6, #114): the same refusal used to
      // look arbitrary when only the classes differed.
      const whyNot = mergedAway ? 'their class is itself merged into another class' : mergeProblem(changed, other)?.replace(/\.$/, '');
      throw new TimetableError(
        `${what} on ${body.date} ${formatHHMM(effStart)}–${formatHHMM(effEnd)}: already teaching ${describeOcc(other, names)}${
          other.extra ? ' (extra class)' : other.modified ? ' (one-off change)' : ''
        }.${whyNot ? ` Merging is not possible: ${whyNot.charAt(0).toLowerCase()}${whyNot.slice(1)}.` : ''}`,
        409,
        { conflict: 'teacher' }
      );
    }
    const a = c.audience.filter(involves);
    if (a.length && !body.force) {
      const other = a[0]!.find((o) => o.key !== changedKey)!;
      throw new TimetableError(`That campus grade-division already has a class then: ${describeOcc(other, names)}`, 409, {
        conflict: 'audience',
        canForce: true,
      });
    }
  }

  if (data.slotId) {
    const swapped = await prisma.scheduleOverride.findFirst({
      where: { slotId: data.slotId, date: data.date, swapGroup: { not: null } },
      select: { id: true },
    });
    if (swapped) throw new TimetableError('This class is part of a teacher swap on that date. Remove the swap first.', 409, { conflict: 'swap' });
    // One change per slot per date: replace any earlier override for it.
    return prisma.scheduleOverride.upsert({
      where: { slotId_date: { slotId: data.slotId, date: data.date } },
      create: data,
      update: data,
    });
  }
  return prisma.scheduleOverride.create({ data });
}

export async function deleteOverride(id: string) {
  const o = await prisma.scheduleOverride.findUnique({ where: { id } });
  if (!o) throw new TimetableError('Override not found', 404);
  if (o.swapGroup) {
    // A swap is one change: both halves go together (Dec 6, #126).
    await prisma.scheduleOverride.deleteMany({ where: { swapGroup: o.swapGroup } });
    return;
  }
  await prisma.scheduleOverride.delete({ where: { id } });
}

// ------------------------------------------------------------------- swap

export const swapBody = z.object({
  date: z.string().refine(isLocalDate, 'Use a YYYY-MM-DD date'),
  /** Teacher 1's class and Teacher 2's class (weekly slots on that date). */
  slotA: z.string().min(1, 'Pick Teacher 1\'s class'),
  slotB: z.string().min(1, 'Pick Teacher 2\'s class'),
  note: z.string().max(200).optional().nullable(),
  academicYear: z.string().max(16).optional().nullable(),
});
export type SwapBody = z.infer<typeof swapBody>;

/**
 * Swap two teachers' classes for one day (Dec 6, #126). Each class keeps its
 * own time; the teachers change places. Same time: always possible. Different
 * times: each teacher must be free at the other class's time. A clash is
 * refused with the reason (no merge offer). Saved as two MODIFY overrides
 * sharing one swapGroup, in one transaction.
 */
export async function createSwap(body: SwapBody) {
  if (body.slotA === body.slotB) throw new TimetableError('Pick two different classes');
  const [a, b] = await Promise.all([
    prisma.timetableSlot.findUnique({ where: { id: body.slotA } }),
    prisma.timetableSlot.findUnique({ where: { id: body.slotB } }),
  ]);
  if (!a || !b) throw new TimetableError('Class not found', 404);
  for (const s of [a, b]) {
    const like = toSlotLike(s);
    if (like.weekday !== weekdayOf(body.date) || !slotActiveOn(like, body.date)) {
      throw new TimetableError(`${s.subject} ${formatHHMM(s.startMinute)}–${formatHHMM(s.endMinute)} is not on the timetable on ${body.date}`);
    }
  }
  const date = dateValue(body.date);
  const existing = await prisma.scheduleOverride.findMany({ where: { date, slotId: { in: [a.id, b.id] } }, select: { slotId: true, kind: true } });
  if (existing.length) {
    throw new TimetableError('One of these classes already has a change on that date (cancelled, substituted or moved). Remove that change first.', 409, { conflict: 'existing' });
  }
  if (a.teacherId === b.teacherId) throw new TimetableError('Both classes have the same teacher. Pick classes of two different teachers.');

  const names = await teacherNames();
  const nameA = names.get(a.teacherId) ?? 'Teacher 1';
  const nameB = names.get(b.teacherId) ?? 'Teacher 2';
  const year = (s: typeof a) =>
    body.academicYear && isAcademicYearLabel(body.academicYear) ? body.academicYear : s.academicYear || academicYearForDate(body.date);
  const half = (s: typeof a, teacherId: string) => ({
    kind: 'MODIFY' as const,
    date,
    slotId: s.id,
    teacherId,
    campus: null,
    campuses: [] as string[],
    grade: null,
    divisions: [] as string[],
    allDivisions: false,
    subject: null,
    startMinute: null,
    endMinute: null,
    note: body.note?.trim() || null,
    mergeIntoKey: null,
    academicYear: year(s),
  });
  const rowA = half(a, b.teacherId);
  const rowB = half(b, a.teacherId);

  // Teachers free at the swapped times? (Same time: they simply trade classes.)
  const { slots, overrides } = await loadSchedule(body.date, body.date);
  const candidates: OverrideLike[] = [
    { ...rowA, id: '__swapA__', date: body.date },
    { ...rowB, id: '__swapB__', date: body.date },
  ];
  const others = overrides.filter((o) => !(o.slotId && (o.slotId === a.id || o.slotId === b.id) && o.kind !== 'EXTRA'));
  const occs = occurrencesOn(body.date, slots, [...others, ...candidates], appTimeZone());
  const keyA = `slot:${a.id}:${body.date}`;
  const keyB = `slot:${b.id}:${body.date}`;
  const clashes = occurrenceConflicts(occs).teacher;
  for (const [key, who] of [
    [keyA, nameB],
    [keyB, nameA],
  ] as const) {
    const pair = clashes.find((p) => p.some((o) => o.key === key));
    if (!pair) continue;
    const mine = pair.find((o) => o.key === key)!;
    const other = pair.find((o) => o.key !== key)!;
    throw new TimetableError(
      `Cannot swap: ${who} is not free at ${formatHHMM(mine.startMinute)}–${formatHHMM(mine.endMinute)} on ${body.date} (already teaching ${describeOcc(other, names)}).`,
      409,
      { conflict: 'teacher' }
    );
  }

  const group = `swap_${randomUUID()}`;
  return prisma.$transaction([
    prisma.scheduleOverride.create({ data: { ...rowA, swapGroup: group } }),
    prisma.scheduleOverride.create({ data: { ...rowB, swapGroup: group } }),
  ]);
}
