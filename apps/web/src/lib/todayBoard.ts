/**
 * Admin Today tab (Dec 6, #118): one section per campus, classes by start
 * time, then grade and division (naturally). A class on several campuses is
 * listed under each of them ("shared with …") but counted once in the total.
 * Pure, unit-tested (tests/dec6p4.test.ts).
 */
import { naturalCompare } from './naturalSort';

export type TodayTagName = 'ongoing' | 'late' | 'not_taken' | 'starts' | 'completed';

export type TodayRowBase = {
  key: string;
  tag: TodayTagName;
  startMinute: number;
  endMinute: number;
  campuses: string[];
  grade: string;
  /** Display, e.g. "A, B" or "all"; sorts after the grade. */
  divisions: string;
};

export type TodaySection<R> = { campus: string; rows: (R & { sharedWith: string[] })[]; counts: Record<TodayTagName, number> };

export function emptyCounts(): Record<TodayTagName, number> {
  return { ongoing: 0, late: 0, not_taken: 0, starts: 0, completed: 0 };
}

export function compareTodayRows(a: TodayRowBase, b: TodayRowBase): number {
  return (
    a.startMinute - b.startMinute ||
    naturalCompare(a.grade, b.grade) ||
    naturalCompare(a.divisions, b.divisions) ||
    a.endMinute - b.endMinute ||
    a.key.localeCompare(b.key)
  );
}

/**
 * Sections in `campusOrder` (then any other campus, naturally); `filter`
 * ('' = all) keeps one campus. `total` counts each class once.
 */
export function todaySections<R extends TodayRowBase>(
  rows: readonly R[],
  campusOrder: readonly string[],
  filter = '',
  /** Only these states ('all'/empty = every state). Counts always cover every state, so chips keep their numbers. */
  status: readonly TodayTagName[] | 'all' = 'all'
): { sections: TodaySection<R>[]; total: Record<TodayTagName, number>; count: number } {
  const by = new Map<string, (R & { sharedWith: string[] })[]>();
  const counted = new Set<string>();
  const total = emptyCounts();
  for (const r of rows) {
    const list = r.campuses.length ? r.campuses : [''];
    let inView = false;
    for (const c of list) {
      if (filter && c !== filter) continue;
      inView = true;
      if (status !== 'all' && status.length && !status.includes(r.tag)) continue;
      by.set(c, [...(by.get(c) ?? []), { ...r, sharedWith: list.filter((x) => x !== c && x) }]);
    }
    if (inView && !counted.has(r.key)) {
      counted.add(r.key);
      total[r.tag]++;
    }
  }
  const rank = new Map(campusOrder.map((c, i) => [c, i]));
  const campuses = [...by.keys()].sort((a, b) => {
    const ra = rank.get(a) ?? Number.MAX_SAFE_INTEGER;
    const rb = rank.get(b) ?? Number.MAX_SAFE_INTEGER;
    return ra - rb || (a ? (b ? naturalCompare(a, b) : -1) : 1);
  });
  const sections = campuses.map((campus) => {
    const list = by.get(campus)!.sort(compareTodayRows);
    const counts = emptyCounts();
    for (const r of list) counts[r.tag]++;
    return { campus, rows: list, counts };
  });
  return { sections, total, count: counted.size };
}

/** "2 live · 1 late · 3 later today" (only the non-zero ones). */
export function countsSummary(c: Record<TodayTagName, number>): string {
  return (
    [
      [c.ongoing, 'live'],
      [c.late, 'late'],
      [c.starts, 'later today'],
      [c.completed, 'done'],
      [c.not_taken, 'not held'],
    ] as const
  )
    .filter(([n]) => n > 0)
    .map(([n, l]) => `${n} ${l}`)
    .join(' · ');
}

/** Status chips on the Today tab (100 classes a day, Dec 7 audit). */
export const TODAY_FILTERS: { id: string; label: string; tags: TodayTagName[] | 'all' }[] = [
  { id: 'all', label: 'All', tags: 'all' },
  { id: 'attention', label: 'Needs attention', tags: ['late', 'not_taken'] },
  { id: 'live', label: 'Live', tags: ['ongoing'] },
  { id: 'late', label: 'Late', tags: ['late'] },
  { id: 'next', label: 'Later today', tags: ['starts'] },
  { id: 'not_taken', label: 'Not held', tags: ['not_taken'] },
  { id: 'done', label: 'Done', tags: ['completed'] },
];

export function filterCount(total: Record<TodayTagName, number>, tags: TodayTagName[] | 'all'): number {
  return tags === 'all' ? Object.values(total).reduce((a, b) => a + b, 0) : tags.reduce((a, t) => a + total[t], 0);
}
