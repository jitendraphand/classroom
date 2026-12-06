/**
 * Sortable admin lists (Dec 6, #120). Click a heading to sort by it, click
 * again to reverse; the rest of the default order breaks ties (for example
 * campus → time → grade). Text compares naturally ("Grade 2" before
 * "Grade 10"), empty values last. Pure, unit-tested (tests/dec6p4.test.ts).
 */
import { naturalCompare } from './naturalSort';

export type SortDir = 'asc' | 'desc';
export type SortState<K extends string> = { key: K; dir: SortDir } | null;
export type SortValue = string | number | null | undefined;

export function compareValues(a: SortValue, b: SortValue): number {
  const ea = a == null || a === '';
  const eb = b == null || b === '';
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return naturalCompare(String(a), String(b));
}

/** Click on a heading: new key → ascending; same key → reversed. */
export function nextSort<K extends string>(cur: SortState<K>, key: K): SortState<K> {
  if (!cur || cur.key !== key) return { key, dir: 'asc' };
  return { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' };
}

/**
 * Rows sorted by `state` first (if any), then by `defaults` in order.
 * Empty values stay last in both directions.
 */
export function sortRows<T, K extends string>(
  rows: readonly T[],
  get: (row: T, key: K) => SortValue,
  state: SortState<K>,
  defaults: readonly K[]
): T[] {
  const chain: { key: K; dir: SortDir }[] = [];
  if (state) chain.push(state);
  for (const k of defaults) if (!state || k !== state.key) chain.push({ key: k, dir: 'asc' });
  return [...rows].sort((x, y) => {
    for (const { key, dir } of chain) {
      const a = get(x, key);
      const b = get(y, key);
      const empty = (v: SortValue) => v == null || v === '';
      if (empty(a) !== empty(b)) return empty(a) ? 1 : -1;
      const c = compareValues(a, b);
      if (c) return dir === 'asc' ? c : -c;
    }
    return 0;
  });
}
