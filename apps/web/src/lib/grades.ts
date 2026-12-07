/**
 * Grade / division helpers. Grades and divisions are stored as plain
 * normalised strings (grade "7", division "B") on every row; the admin master
 * list (Grade / Division tables, lib/gradeMaster.ts) only feeds dropdowns and
 * validates new entries. Pure module (no Prisma) so it is unit-tested.
 */

/** Division value meaning "every division of the grade". */
export const ALL_DIVISIONS = '*';

/** Longest canonical grade ("7", "XII", "NURSERY"). */
export const MAX_GRADE_LENGTH = 16;

/**
 * Longest raw campus / grade / division text an API accepts before it is
 * normalised. Raw input may carry a prefix or spaces ("Grade 7",
 * "Division A", "Airport Campus"); the normalisers then cut
 * the canonical code to MAX_CAMPUS_LENGTH / MAX_GRADE_LENGTH /
 * MAX_DIVISION_LENGTH, the same limits the admin master list uses. Keep API
 * validators on this constant rather than a smaller literal: a max(16) on the
 * extra-class divisions rejected a 17-letter division name (Nov 22).
 */
export const MAX_AUDIENCE_INPUT_LENGTH = 64;

/** "Grade 7", " 7 ", "class 7" → "7"; "xii" → "XII". */
export function normalizeGrade(raw: unknown): string {
  let s = String(raw ?? '').trim().replace(/\s+/g, ' ');
  s = s.replace(/^(grade|class|std\.?|standard)\s*/i, '');
  return s.toUpperCase().slice(0, MAX_GRADE_LENGTH);
}

/** Longest campus name accepted. */
export const MAX_CAMPUS_LENGTH = 32;

/**
 * Canonical campus: trimmed, upper-cased, inner spaces removed, so matching is
 * case- and space-insensitive like divisions ("cc", " C C " → "CC";
 * "North Campus" → "NORTHCAMPUS").
 */
export function normalizeCampus(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .slice(0, MAX_CAMPUS_LENGTH);
}

/** Longest division accepted (word divisions such as "Mahaveer"). */
export const MAX_DIVISION_LENGTH = 32;

/**
 * Canonical division: trimmed, upper-cased, inner spaces removed.
 * " b " → "B"; "Mahaveer" / "MAHAVEER" → "MAHAVEER"; "Div A" / "Section-B" → "A" / "B";
 * "all" / "*" → "*". Comparisons everywhere go through this, so matching is
 * case-insensitive; `displayDivision` shows the stored form unchanged.
 * The prefix is only stripped when followed by a separator, so words that
 * merely start with it ("Divya", "Second") are kept intact.
 */
export function normalizeDivision(raw: unknown): string {
  const s = String(raw ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  if (s === '*' || s === 'ALL') return ALL_DIVISIONS;
  return s
    .replace(/^(?:(?:DIV|SEC)\.\s*|(?:DIV|DIVISION|SECTION|SEC)(?:\s+|\s*[-:]\s*))(?=\S)/, '')
    .replace(/\s+/g, '')
    .slice(0, MAX_DIVISION_LENGTH);
}

/**
 * Display form of a canonical division: exactly as stored ("A", "GA",
 * "GROKTESTA", "MAHAVEER"); "*" → "ALL". No re-casing: the old "friendly"
 * form turned the admin's "GROKTESTA" into "Groktesta" (Nov 7 trial).
 * Where the master list's own label is at hand, show that label instead.
 */
export function displayDivision(d: string): string {
  if (d === ALL_DIVISIONS) return 'ALL';
  return d;
}

export type Assignment = { campus: string; grade: string; division: string };

/**
 * Audience of a class / slot: one grade, some (or all) divisions, and one or
 * more campuses. `campus` is the first (primary) campus, kept on every row for
 * indexes and older readers; `campuses` lists every campus (Nov 25: a slot or
 * ad-hoc class may cover any combination of campuses). Rows written before
 * `campuses` existed have it empty (or missing): read through audienceCampuses.
 */
export type Audience = { campus: string; campuses?: string[] | null; grade: string; divisions: string[]; allDivisions: boolean };

/** Every campus of an audience, canonical and de-duplicated, primary first. */
export function audienceCampuses(a: { campus?: string | null; campuses?: string[] | null }): string[] {
  const out: string[] = [];
  for (const c of [a.campus ?? '', ...(a.campuses ?? [])]) {
    const n = normalizeCampus(c);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

/**
 * Normalise a campus selection (string or list, any spelling) to canonical,
 * de-duplicated codes in the given order: [primary, ...rest].
 */
export function parseCampusList(raw: string | string[] | null | undefined): string[] {
  const items = Array.isArray(raw) ? raw : String(raw ?? '').split(/[,;]+/);
  const out: string[] = [];
  for (const c of items) {
    const n = normalizeCampus(c);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

/**
 * Parse "7-A, 7-B, 8-*" / "7A 7B 8 ALL" style text from the admin form, for
 * one campus ("CC:7-A" picks another campus per token).
 * Returns normalised, de-duplicated triples; throws on an unparseable token.
 */
export function parseAssignments(text: string, campus: string): Assignment[] {
  const out: Assignment[] = [];
  const seen = new Set<string>();
  const tokens = text
    .split(/[,;\n]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  for (const raw of tokens) {
    // Optional "CAMPUS@" prefix: "CC@7-A".
    const at = raw.indexOf('@');
    const c = normalizeCampus(at > 0 ? raw.slice(0, at) : campus);
    const tok = at > 0 ? raw.slice(at + 1).trim() : raw;
    if (!c) throw new Error(`Pick a campus for "${raw}".`);
    // "7-A", "7 A", "7/Mahaveer", "Grade 7: Mahaveer", "7A".
    const m = /^(.+?)\s*[-/:\s]\s*(\*|all|[A-Za-z0-9]+)$/i.exec(tok) || /^(\d+)([A-Za-z])$/.exec(tok);
    if (!m) throw new Error(`Cannot read "${tok}". Use grade-division, e.g. 7-A or 8-ALL.`);
    const grade = normalizeGrade(m[1]);
    const division = normalizeDivision(m[2]);
    if (!grade || !division) throw new Error(`Cannot read "${tok}".`);
    const key = `${c}|${grade}|${division}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ campus: c, grade, division });
  }
  return out;
}

/** "CC@7-A": the admin form / API text format (parseAssignments reads it back). */
export function formatAssignment(a: Assignment): string {
  return `${a.campus}@${a.grade}-${displayDivision(a.division)}`;
}

/** "CC · 7-A" for display. */
export function displayAssignment(a: Assignment): string {
  return `${a.campus} · ${a.grade}-${displayDivision(a.division)}`;
}

/** "CC · 7-A, B" or "CC · 7 (all divisions)"; several campuses: "CC, NORTH · 7-A". */
export function formatAudience(campus: string | string[], grade: string, divisions: string[], allDivisions: boolean): string {
  const list = Array.isArray(campus) ? campus.filter(Boolean) : campus ? [campus] : [];
  const c = list.length ? `${list.join(', ')} · ` : '';
  if (allDivisions) return `${c}${grade} (all divisions)`;
  return `${c}${grade}-${[...divisions].sort().map(displayDivision).join(', ')}`;
}

/** formatAudience for a row (every campus of a multi-campus audience). */
export function formatAudienceOf(a: Audience): string {
  return formatAudience(audienceCampuses(a), a.grade, a.divisions, a.allDivisions);
}

/**
 * May a teacher with these assignments teach this audience?
 * - every requested division must be assigned (or the grade assigned with "*");
 * - "all divisions" needs the whole grade ("*") assigned, because it includes
 *   divisions the teacher may not be assigned to.
 */
export function canTeachAudience(
  assignments: Assignment[],
  campus: string | string[],
  grade: string,
  divisions: string[],
  allDivisions: boolean,
  /**
   * Dec 7: does this division exist on this campus (Grades & divisions)?
   * Divisions belong to one campus, so with several campuses a division is
   * only checked where it exists. Default: everywhere (the strict rule).
   */
  onCampus: (campus: string, division: string) => boolean = () => true
): boolean {
  if (Array.isArray(campus)) {
    const list = parseCampusList(campus);
    if (!list.length) return false;
    // All divisions: the whole grade must be assigned on each campus.
    if (allDivisions || list.length === 1) return list.every((c) => canTeachAudience(assignments, c, grade, divisions, allDivisions));
    // The grade must be assigned on each campus; each division must be taught
    // on every chosen campus where it exists, and exist on at least one.
    const g = normalizeGrade(grade);
    const divs = [...new Set(divisions.map(normalizeDivision).filter(Boolean))];
    if (!divs.length) return false;
    if (!list.every((c) => assignments.some((a) => normalizeCampus(a.campus) === c && normalizeGrade(a.grade) === g))) return false;
    return divs.every((d) => {
      const where = list.filter((c) => onCampus(c, d));
      return where.length > 0 && where.every((c) => canTeachAudience(assignments, c, grade, [d], false));
    });
  }
  const g = normalizeGrade(grade);
  const c = normalizeCampus(campus);
  const mine = assignments.filter((a) => normalizeCampus(a.campus) === c && normalizeGrade(a.grade) === g);
  if (!mine.length) return false;
  const whole = mine.some((a) => normalizeDivision(a.division) === ALL_DIVISIONS);
  if (allDivisions) return whole;
  const divs = divisions.map(normalizeDivision).filter(Boolean);
  if (!divs.length) return false;
  if (whole) return true;
  const set = new Set(mine.map((a) => normalizeDivision(a.division)));
  return divs.every((d) => set.has(d));
}

/** Does a (campus, grade, division) student belong to this audience? */
export function audienceIncludes(
  audience: Audience,
  student: { campus: string; grade: string; division: string }
): boolean {
  const { campus, grade, division } = student;
  if (!audienceCampuses(audience).includes(normalizeCampus(campus))) return false;
  if (normalizeGrade(audience.grade) !== normalizeGrade(grade)) return false;
  if (audience.allDivisions) return true;
  const d = normalizeDivision(division);
  return audience.divisions.some((x) => normalizeDivision(x) === d);
}

/** Do two audiences share at least one campus-grade-division? */
export function audiencesOverlap(a: Audience, b: Audience): boolean {
  const bc = new Set(audienceCampuses(b));
  if (!audienceCampuses(a).some((c) => bc.has(c))) return false;
  if (normalizeGrade(a.grade) !== normalizeGrade(b.grade)) return false;
  if (a.allDivisions || b.allDivisions) return true;
  const set = new Set(a.divisions.map(normalizeDivision));
  return b.divisions.some((d) => set.has(normalizeDivision(d)));
}

/** "A, B" → {divisions:["A","B"]}; "ALL" / "*" → {allDivisions:true}. */
export function parseDivisionList(raw: string | string[]): { divisions: string[]; allDivisions: boolean } {
  const items = (Array.isArray(raw) ? raw : raw.split(/[,;\s/]+/)).map(normalizeDivision).filter(Boolean);
  if (items.includes(ALL_DIVISIONS)) return { divisions: [], allDivisions: true };
  return { divisions: [...new Set(items)].sort(), allDivisions: false };
}
