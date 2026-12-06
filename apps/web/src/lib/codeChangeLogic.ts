/**
 * Admin "Change code" for a campus, grade or division (Dec 4, #110): pure rules.
 *
 * A code in use is moved everywhere at once (lib/codeChange.ts) and the old
 * code is kept as an alias on the master row, so school-app links that still
 * send the old code keep landing in the right class. Aliases are only read at
 * join time; stored rows always hold the current code.
 */
import { normalizeCampus, normalizeDivision, normalizeGrade } from './grades';

export type CodeKind = 'campus' | 'grade' | 'division';

/** A master row as far as codes go: its current code and earlier ones. */
export type CodedRow = { id: string; name: string; aliases?: string[] };
export type CodedGrade = CodedRow & { divisions: CodedRow[] };

export const normalizeCode = (kind: CodeKind, raw: string): string =>
  kind === 'campus' ? normalizeCampus(raw) : kind === 'grade' ? normalizeGrade(raw) : normalizeDivision(raw);

const whatOf = (kind: CodeKind) => (kind === 'campus' ? 'Campus' : kind === 'grade' ? 'Grade' : 'Division');

/** Current code for `code`: itself, or the row that lists it as an alias. */
export function resolveAlias(rows: CodedRow[], code: string): string {
  if (!code || rows.some((r) => r.name === code)) return code;
  const hit = rows.find((r) => (r.aliases ?? []).includes(code));
  return hit ? hit.name : code;
}

/**
 * Map a join's campus / grade / division through the aliases (the division
 * within its — already mapped — grade). Unknown codes pass through untouched.
 */
export function applyJoinAliases<T extends { campus: string | null; grade: string; division: string }>(
  claims: T,
  campuses: CodedRow[],
  grades: CodedGrade[]
): T {
  const campus = claims.campus ? resolveAlias(campuses, normalizeCampus(claims.campus)) : claims.campus;
  const grade = resolveAlias(grades, normalizeGrade(claims.grade));
  const g = grades.find((x) => x.name === grade);
  const division = g ? resolveAlias(g.divisions, normalizeDivision(claims.division)) : claims.division;
  if (campus === claims.campus && grade === claims.grade && division === claims.division) return claims;
  return { ...claims, campus, grade, division };
}

/**
 * Why `to` cannot become the code of `row` (siblings = the other rows of the
 * same list: campuses, grades, or the divisions of one grade). null = fine.
 * Another row's current code or alias would make joins ambiguous.
 */
export function codeChangeProblem(kind: CodeKind, row: CodedRow, siblings: CodedRow[], to: string): string | null {
  const what = whatOf(kind);
  if (!to) return `Enter the new ${kind} code.`;
  if (kind === 'campus' && to === 'ALL') return '"ALL" is reserved.';
  if (kind === 'division' && to === '*') return '"*" is reserved.';
  if (to === row.name) return `${what} code is already ${to}.`;
  const other = siblings.find((s) => s.id !== row.id && (s.name === to || (s.aliases ?? []).includes(to)));
  if (other) {
    return other.name === to
      ? `${what} ${to} already exists. Pick another code.`
      : `${to} is an extra code of ${what.toLowerCase()} ${other.name} (links still use it). Pick another code.`;
  }
  return codeLimitProblem(kind, row, to);
}

/** Aliases after a move: keep the old code, drop the new one (it is current now). */
export function nextAliases(row: CodedRow, to: string): string[] {
  const out = (row.aliases ?? []).filter((a) => a !== to);
  if (!out.includes(row.name)) out.push(row.name);
  return out;
}

/**
 * Up to three codes per campus, grade or division (Dec 6): the main code plus
 * two extra codes. Extra codes are only read when a link or join form sends
 * them; everything is stored under the main code.
 */
export const MAX_EXTRA_CODES = 2;
export const MAX_CODES = MAX_EXTRA_CODES + 1;

/** "VI · also 6, Six" (the main code first). */
export function codesLine(row: CodedRow): string {
  const extra = row.aliases ?? [];
  return extra.length ? `${row.name} · also ${extra.join(', ')}` : row.name;
}

/** Changing the main code to a new code keeps the old one: refused when that would make a 4th code. */
export function codeLimitProblem(kind: CodeKind, row: CodedRow, to: string): string | null {
  if (nextAliases(row, to).length <= MAX_EXTRA_CODES) return null;
  return `${whatOf(kind)} ${row.name} already has ${MAX_CODES} codes (${codesLine(row)}). Remove one of its extra codes first (links that still send it will stop working), or make an extra code the main one.`;
}

/** Why `code` cannot be added as an extra code of `row`. null = fine. */
export function extraCodeProblem(kind: CodeKind, row: CodedRow, siblings: CodedRow[], code: string): string | null {
  const what = whatOf(kind);
  if (!code) return 'Enter the extra code.';
  if (kind === 'campus' && code === 'ALL') return '"ALL" is reserved.';
  if (kind === 'division' && code === '*') return '"*" is reserved.';
  if (code === row.name) return `${code} is already the main code.`;
  if ((row.aliases ?? []).includes(code)) return `${code} is already an extra code of ${what.toLowerCase()} ${row.name}.`;
  const other = siblings.find((s) => s.id !== row.id && (s.name === code || (s.aliases ?? []).includes(code)));
  if (other) {
    return other.name === code
      ? `${what} ${code} already exists. Use Change code on it to merge, or pick another code.`
      : `${code} is already a code of ${what.toLowerCase()} ${other.name}. Pick another code.`;
  }
  if ((row.aliases ?? []).length >= MAX_EXTRA_CODES) {
    return `${what} ${row.name} already has ${MAX_CODES} codes (${codesLine(row)}). Remove one first.`;
  }
  return null;
}

/**
 * Display name after a main-code change (Dec 6): it stays, so "Grade 6" is
 * still "Grade 6" with code VI. Only a name that is just the code itself
 * ("AIRPORT" for code AIRPORT) follows the new code. An explicit label wins.
 */
export function labelAfterCodeChange(label: string, from: string, typed: string, explicit?: string): string {
  const tidy = (x: string) => x.trim().replace(/\s+/g, ' ').slice(0, 40);
  if (explicit && tidy(explicit)) return tidy(explicit);
  return tidy(label).toUpperCase() === from.toUpperCase() ? tidy(typed) : label;
}

export type Moved = Record<string, number>;

const LABELS: Record<string, string> = {
  students: 'student(s)',
  teacherAssignments: 'teacher assignment(s)',
  timetableSlots: 'timetable slot(s)',
  scheduleOverrides: 'timetable override(s)',
  classSessions: 'class session(s) incl. history',
  divisions: 'division campus list(s)',
};

export function describeMoved(moved: Moved): string {
  const parts = Object.entries(moved)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${LABELS[k] ?? k}`);
  return parts.length ? parts.join(', ') : 'nothing else uses it yet';
}
