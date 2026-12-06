/**
 * Timetable editor helpers (Dec 6, #119 #121 #126), pure and unit-tested
 * (tests/dec6p4.test.ts): class labels for the one-off change form, the
 * classes a teacher has on a date, the week grid, and swap pairs in the list.
 */
import { formatAudience } from './grades';
import { naturalCompare } from './naturalSort';

export type ViewSlot = {
  id: string;
  teacherId: string;
  teacherName: string;
  campus: string;
  campuses?: string[];
  grade: string;
  divisions: string[];
  allDivisions: boolean;
  subject: string;
  weekday: number;
  start: string;
  end: string;
  effectiveFrom: string | null;
  effectiveTo: string | null;
};

/** Monday first, Sunday last. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function weekdayOfDate(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Position of a weekday in the Monday-first week (sorting). */
export function dayRank(weekday: number): number {
  return (weekday + 6) % 7;
}

export function slotCampuses(s: Pick<ViewSlot, 'campus' | 'campuses'>): string[] {
  return s.campuses?.length ? s.campuses : [s.campus].filter(Boolean);
}

/** "6-A" / "6-A, B" / "6 (all divisions)", without the campus. */
export function gradeDivLabel(s: Pick<ViewSlot, 'grade' | 'divisions' | 'allDivisions'>): string {
  return formatAudience([], s.grade, s.divisions, s.allDivisions);
}

/** "10:00–10:45 · Maths · 6-A · AIRPORTCAMPUS" (the one-off change form, #119). */
export function classOptionLabel(s: ViewSlot): string {
  return `${s.start}–${s.end} · ${s.subject} · ${gradeDivLabel(s)} · ${slotCampuses(s).join(', ')}`;
}

/** Weekly slots that run on this date. */
export function slotsOnDate<T extends ViewSlot>(slots: readonly T[], date: string): T[] {
  if (!date) return [];
  const wd = weekdayOfDate(date);
  return slots.filter((s) => s.weekday === wd && (!s.effectiveFrom || date >= s.effectiveFrom) && (!s.effectiveTo || date <= s.effectiveTo));
}

/** One teacher's classes on a date, by time (then grade, naturally). */
export function teacherClassesOn<T extends ViewSlot>(slots: readonly T[], date: string, teacherId: string): T[] {
  if (!teacherId) return [];
  return slotsOnDate(slots, date)
    .filter((s) => s.teacherId === teacherId)
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || naturalCompare(gradeDivLabel(a), gradeDivLabel(b)));
}

/** Teachers with at least one class on the date, by name, with how many. */
export function teachersOnDate(slots: readonly ViewSlot[], date: string): { id: string; name: string; count: number }[] {
  const m = new Map<string, { id: string; name: string; count: number }>();
  for (const s of slotsOnDate(slots, date)) {
    const t = m.get(s.teacherId) ?? { id: s.teacherId, name: s.teacherName, count: 0 };
    t.count++;
    m.set(s.teacherId, t);
  }
  return [...m.values()].sort((a, b) => naturalCompare(a.name, b.name));
}

/** Week grid (#121): days as columns, distinct times as rows. */
export function weekGrid<T extends ViewSlot>(slots: readonly T[]): { times: { start: string; end: string; key: string }[]; cell: (weekday: number, key: string) => T[] } {
  const times = new Map<string, { start: string; end: string; key: string }>();
  const cells = new Map<string, T[]>();
  for (const s of slots) {
    const key = `${s.start}-${s.end}`;
    times.set(key, { start: s.start, end: s.end, key });
    const ck = `${s.weekday}|${key}`;
    cells.set(ck, [...(cells.get(ck) ?? []), s]);
  }
  for (const list of cells.values()) list.sort((a, b) => naturalCompare(gradeDivLabel(a), gradeDivLabel(b)) || naturalCompare(a.subject, b.subject));
  return {
    times: [...times.values()].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end)),
    cell: (weekday, key) => cells.get(`${weekday}|${key}`) ?? [],
  };
}

/** The list of one-off changes, with both halves of a teacher swap as one entry (#126). */
export type ChangeItem<O> = { id: string; type: 'single'; row: O } | { id: string; type: 'swap'; rows: [O, O] };

export function groupChanges<O extends { id: string; swapGroup?: string | null }>(rows: readonly O[]): ChangeItem<O>[] {
  const out: ChangeItem<O>[] = [];
  const seen = new Map<string, O>();
  for (const r of rows) {
    if (!r.swapGroup) {
      out.push({ id: r.id, type: 'single', row: r });
      continue;
    }
    const first = seen.get(r.swapGroup);
    if (!first) {
      seen.set(r.swapGroup, r);
      continue;
    }
    out.push({ id: r.swapGroup, type: 'swap', rows: [first, r] });
    seen.delete(r.swapGroup);
  }
  // A half whose partner is outside the listed dates still shows (as itself).
  for (const r of seen.values()) out.push({ id: r.id, type: 'single', row: r });
  return out;
}
