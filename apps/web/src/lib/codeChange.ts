/**
 * Admin "Change code" (Dec 4, #110): move a campus, grade or division to a new
 * code everywhere in one transaction, keep the old code as an alias (so
 * school-app join links that still send it keep working) and log it.
 *
 * Preview runs the very same statements and rolls back, so the counts shown
 * before confirming are exactly what the move will change.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from './db';
import {
  codeChangeProblem,
  describeMoved,
  nextAliases,
  normalizeCode,
  type CodeKind,
  type CodedRow,
  type Moved,
} from './codeChangeLogic';

type Tx = Prisma.TransactionClient;

/** Replace `from` with `to` in a text[] column, keeping order and dropping duplicates. */
const swapArray = (col: Prisma.Sql, from: string, to: string) => Prisma.sql`ARRAY(
  SELECT x FROM unnest(array_replace(${col}, ${from}, ${to})) WITH ORDINALITY t(x, i)
  GROUP BY x ORDER BY min(i))`;

/** One statement per audience table, in order (one connection inside a transaction). */
async function eachTable(f: (table: Prisma.Sql) => Promise<number>): Promise<number[]> {
  const out: number[] = [];
  for (const t of ['TimetableSlot', 'ScheduleOverride', 'ClassSession']) out.push(await f(Prisma.raw(`"${t}"`)));
  return out;
}

async function moveCampus(tx: Tx, from: string, to: string): Promise<Moved> {
  // A teacher assigned to both codes for the same class: keep one row.
  await tx.$executeRaw`DELETE FROM "TeacherAssignment" a WHERE a.campus = ${from} AND EXISTS (
    SELECT 1 FROM "TeacherAssignment" b WHERE b."teacherId" = a."teacherId" AND b.campus = ${to}
      AND b.grade = a.grade AND b.division = a.division)`;
  const teacherAssignments = await tx.$executeRaw`UPDATE "TeacherAssignment" SET campus = ${to} WHERE campus = ${from}`;
  const [slots, overrides, sessions] = await eachTable((table) =>
    tx.$executeRaw`UPDATE ${table} SET
        campus = CASE WHEN campus = ${from} THEN ${to} ELSE campus END,
        campuses = ${swapArray(Prisma.raw('campuses'), from, to)}
        WHERE campus = ${from} OR ${from} = ANY(campuses)`
  );
  const students = await tx.$executeRaw`UPDATE "Student" SET campus = ${to} WHERE campus = ${from}`;
  const divisions = await tx.$executeRaw`UPDATE "Division" SET campuses = ${swapArray(Prisma.raw('campuses'), from, to)}
    WHERE ${from} = ANY(campuses)`;
  return { students, teacherAssignments, timetableSlots: slots, scheduleOverrides: overrides, classSessions: sessions, divisions };
}

async function moveGrade(tx: Tx, from: string, to: string): Promise<Moved> {
  await tx.$executeRaw`DELETE FROM "TeacherAssignment" a WHERE a.grade = ${from} AND EXISTS (
    SELECT 1 FROM "TeacherAssignment" b WHERE b."teacherId" = a."teacherId" AND b.campus = a.campus
      AND b.grade = ${to} AND b.division = a.division)`;
  const teacherAssignments = await tx.$executeRaw`UPDATE "TeacherAssignment" SET grade = ${to} WHERE grade = ${from}`;
  const timetableSlots = await tx.$executeRaw`UPDATE "TimetableSlot" SET grade = ${to} WHERE grade = ${from}`;
  const scheduleOverrides = await tx.$executeRaw`UPDATE "ScheduleOverride" SET grade = ${to} WHERE grade = ${from}`;
  const classSessions = await tx.$executeRaw`UPDATE "ClassSession" SET grade = ${to} WHERE grade = ${from}`;
  const students = await tx.$executeRaw`UPDATE "Student" SET grade = ${to} WHERE grade = ${from}`;
  return { students, teacherAssignments, timetableSlots, scheduleOverrides, classSessions };
}

async function moveDivision(tx: Tx, grade: string, from: string, to: string): Promise<Moved> {
  await tx.$executeRaw`DELETE FROM "TeacherAssignment" a WHERE a.grade = ${grade} AND a.division = ${from} AND EXISTS (
    SELECT 1 FROM "TeacherAssignment" b WHERE b."teacherId" = a."teacherId" AND b.campus = a.campus
      AND b.grade = ${grade} AND b.division = ${to})`;
  const teacherAssignments = await tx.$executeRaw`UPDATE "TeacherAssignment" SET division = ${to}
    WHERE grade = ${grade} AND division = ${from}`;
  const [slots, overrides, sessions] = await eachTable((table) =>
    tx.$executeRaw`UPDATE ${table} SET divisions = ${swapArray(Prisma.raw('divisions'), from, to)}
        WHERE grade = ${grade} AND ${from} = ANY(divisions)`
  );
  // Students may carry the division in any case ("a" for "A").
  const students = await tx.$executeRaw`UPDATE "Student" SET division = ${to}
    WHERE grade = ${grade} AND upper(division) = ${from}`;
  return { students, teacherAssignments, timetableSlots: slots, scheduleOverrides: overrides, classSessions: sessions };
}

type Target = {
  kind: CodeKind;
  row: CodedRow & { label: string };
  siblings: CodedRow[];
  /** Divisions: the grade they belong to. */
  grade?: string;
};

async function loadTarget(kind: CodeKind, id: string): Promise<Target | null> {
  if (kind === 'campus') {
    const rows = await prisma.campus.findMany({ select: { id: true, name: true, label: true, aliases: true } });
    const row = rows.find((r) => r.id === id);
    return row ? { kind, row, siblings: rows } : null;
  }
  if (kind === 'grade') {
    const rows = await prisma.grade.findMany({ select: { id: true, name: true, label: true, aliases: true } });
    const row = rows.find((r) => r.id === id);
    return row ? { kind, row, siblings: rows } : null;
  }
  const d = await prisma.division.findUnique({ where: { id }, select: { gradeId: true, grade: { select: { name: true } } } });
  if (!d) return null;
  const rows = await prisma.division.findMany({
    where: { gradeId: d.gradeId },
    select: { id: true, name: true, label: true, aliases: true },
  });
  const row = rows.find((r) => r.id === id)!;
  return { kind, row, siblings: rows, grade: d.grade.name };
}

class Rollback extends Error {
  constructor(readonly moved: Moved) {
    super('preview');
  }
}

export type CodeChangeResult =
  | { ok: true; from: string; to: string; moved: Moved; summary: string; applied: boolean }
  | { ok: false; status: number; error: string };

/**
 * Preview (`apply` false) or perform a code change. `label` (optional) is the
 * new display form; by default the label follows the code when it was equal.
 */
export async function changeCode(
  opts: { kind: CodeKind; id: string; code: string; label?: string; apply: boolean; adminId?: string | null },
  db: PrismaClient = prisma
): Promise<CodeChangeResult> {
  const t = await loadTarget(opts.kind, opts.id);
  if (!t) return { ok: false, status: 404, error: 'Not found' };
  const to = normalizeCode(opts.kind, String(opts.code ?? '').trim());
  const problem = codeChangeProblem(opts.kind, t.row, t.siblings, to);
  if (problem) return { ok: false, status: 409, error: problem };
  const from = t.row.name;
  const label =
    (opts.label ?? '').trim().replace(/\s+/g, ' ').slice(0, 40) ||
    (normalizeCode(opts.kind, t.row.label) === from ? String(opts.code).trim().replace(/\s+/g, ' ').slice(0, 40) : t.row.label);

  const run = async (tx: Tx) => {
    const moved =
      t.kind === 'campus'
        ? await moveCampus(tx, from, to)
        : t.kind === 'grade'
          ? await moveGrade(tx, from, to)
          : await moveDivision(tx, t.grade!, from, to);
    const data = { name: to, label, aliases: nextAliases(t.row, to) };
    if (t.kind === 'campus') await tx.campus.update({ where: { id: t.row.id }, data });
    else if (t.kind === 'grade') await tx.grade.update({ where: { id: t.row.id }, data });
    else await tx.division.update({ where: { id: t.row.id }, data });
    if (!opts.apply) throw new Rollback(moved);
    await tx.codeChangeLog.create({
      data: { kind: t.kind, grade: t.grade ?? null, fromCode: from, toCode: to, moved, adminId: opts.adminId ?? null },
    });
    return moved;
  };

  try {
    const moved = await db.$transaction(run, { timeout: 60_000, isolationLevel: 'Serializable' });
    return { ok: true, from, to, moved, summary: describeMoved(moved), applied: true };
  } catch (e) {
    if (e instanceof Rollback) return { ok: true, from, to, moved: e.moved, summary: describeMoved(e.moved), applied: false };
    if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2002' || e.code === 'P2034')) {
      return { ok: false, status: 409, error: 'Something else changed these codes at the same time. Try again.' };
    }
    throw e;
  }
}

/** Master rows with aliases, for join-time mapping (cached briefly per worker). */
let aliasCache: { at: number; value: Promise<AliasSets> } | null = null;
export type AliasSets = { campuses: CodedRow[]; grades: (CodedRow & { divisions: CodedRow[] })[] };
export function loadAliasSets(maxAgeMs = 10_000): Promise<AliasSets> {
  if (aliasCache && Date.now() - aliasCache.at < maxAgeMs) return aliasCache.value;
  const value = (async () => {
    const [campuses, grades] = await Promise.all([
      prisma.campus.findMany({ select: { id: true, name: true, aliases: true } }),
      prisma.grade.findMany({
        select: { id: true, name: true, aliases: true, divisions: { select: { id: true, name: true, aliases: true } } },
      }),
    ]);
    return { campuses, grades };
  })();
  value.catch(() => {
    aliasCache = null;
  });
  aliasCache = { at: Date.now(), value };
  return value;
}
/** Drop the cache after a change so this worker sees it at once. */
export function forgetAliasSets() {
  aliasCache = null;
}
