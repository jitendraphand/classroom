/**
 * Weekly timetable slots (Nov 29): the admin may only pick the teacher's
 * assigned campus, grade and divisions (one-off extra classes keep every
 * option). These lists feed the pickers' `only` props; the server checks the
 * same rule with canTeachAudience.
 */
import { ALL_DIVISIONS, normalizeCampus, normalizeDivision, normalizeGrade, type Assignment } from './grades';

export type AssignedChoices = {
  /** Campuses the teacher is assigned in. */
  campuses: string[];
  /** Grades the teacher has in every chosen campus. */
  grades: string[];
  /** Divisions of `grade` the teacher has in every chosen campus; undefined = every division. */
  divisions: string[] | undefined;
  /** "All divisions" allowed (whole grade assigned in every chosen campus). */
  allowAll: boolean;
};

export function assignedChoices(assignments: Assignment[], chosenCampuses: string[], grade: string): AssignedChoices {
  const rows = assignments.map((a) => ({ campus: normalizeCampus(a.campus), grade: normalizeGrade(a.grade), division: normalizeDivision(a.division) }));
  const campuses = [...new Set(rows.map((r) => r.campus).filter(Boolean))];
  const chosen = chosenCampuses.map(normalizeCampus).filter((c) => campuses.includes(c));
  const scope = chosen.length ? chosen : campuses;
  const gradesIn = (c: string) => new Set(rows.filter((r) => r.campus === c).map((r) => r.grade));
  const grades = chosen.length
    ? [...gradesIn(chosen[0]!)].filter((g) => chosen.every((c) => gradesIn(c).has(g)))
    : [...new Set(rows.map((r) => r.grade))];
  const g = normalizeGrade(grade);
  let divisions: Set<string> | undefined;
  let allowAll = !!g && scope.length > 0;
  for (const c of scope) {
    const mine = rows.filter((r) => r.campus === c && r.grade === g);
    if (mine.some((r) => r.division === ALL_DIVISIONS)) continue; // whole grade here: no limit
    allowAll = false;
    const set = new Set(mine.map((r) => r.division));
    divisions = divisions ? new Set([...divisions].filter((d) => set.has(d))) : set;
  }
  return { campuses, grades, divisions: divisions ? [...divisions] : undefined, allowAll };
}
