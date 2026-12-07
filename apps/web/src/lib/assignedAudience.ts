/**
 * Weekly timetable slots (Nov 29): the admin may only pick the teacher's
 * assigned campus, grade and divisions (one-off extra classes keep every
 * option). These lists feed the pickers' `only` props; the server checks the
 * same rule with canTeachAudience.
 */
import { divisionOnCampuses } from './gradeMasterLogic';
import { ALL_DIVISIONS, normalizeCampus, normalizeDivision, normalizeGrade, type Assignment } from './grades';

export type AssignedChoices = {
  /** Campuses the teacher is assigned in. */
  campuses: string[];
  /** Grades the teacher has in every chosen campus. */
  grades: string[];
  /** Divisions of `grade` the teacher teaches on every chosen campus where the division exists; undefined = every division. */
  divisions: string[] | undefined;
  /** "All divisions" allowed (whole grade assigned in every chosen campus). */
  allowAll: boolean;
};

export function assignedChoices(
  assignments: Assignment[],
  chosenCampuses: string[],
  grade: string,
  /**
   * Dec 7: the grade's divisions from Grades & divisions with their campuses
   * (divisions belong to one campus). With several campuses a division is
   * offered when the teacher teaches it on every chosen campus where it exists.
   */
  master?: readonly { name: string; campuses?: readonly string[] }[]
): AssignedChoices {
  const rows = assignments.map((a) => ({ campus: normalizeCampus(a.campus), grade: normalizeGrade(a.grade), division: normalizeDivision(a.division) }));
  const campuses = [...new Set(rows.map((r) => r.campus).filter(Boolean))];
  const chosen = chosenCampuses.map(normalizeCampus).filter((c) => campuses.includes(c));
  const scope = chosen.length ? chosen : campuses;
  const gradesIn = (c: string) => new Set(rows.filter((r) => r.campus === c).map((r) => r.grade));
  const grades = chosen.length
    ? [...gradesIn(chosen[0]!)].filter((g) => chosen.every((c) => gradesIn(c).has(g)))
    : [...new Set(rows.map((r) => r.grade))];
  const g = normalizeGrade(grade);
  const mineIn = (c: string) => rows.filter((r) => r.campus === c && r.grade === g);
  const whole = (c: string) => mineIn(c).some((r) => r.division === ALL_DIVISIONS);
  const allowAll = !!g && scope.length > 0 && scope.every(whole);
  if (!g || !scope.length || allowAll) return { campuses, grades, divisions: undefined, allowAll };
  const onCampus = (c: string, d: string) => {
    const m = master?.find((x) => normalizeDivision(x.name) === d);
    return !m || divisionOnCampuses(m, [c]);
  };
  const teaches = (c: string, d: string) => whole(c) || mineIn(c).some((r) => r.division === d);
  // Candidates: the grade's divisions (when known), else every assigned one.
  const candidates = new Set<string>(
    master?.length ? master.map((x) => normalizeDivision(x.name)) : rows.filter((r) => r.grade === g && r.division !== ALL_DIVISIONS).map((r) => r.division)
  );
  const divisions = [...candidates].filter((d) => {
    if (!d || d === ALL_DIVISIONS) return false;
    const where = scope.filter((c) => onCampus(c, d));
    return where.length > 0 && where.every((c) => teaches(c, d));
  });
  return { campuses, grades, divisions, allowAll };
}
