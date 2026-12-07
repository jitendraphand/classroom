/**
 * Dec 7 audit (100 classes a day): Today tab status chips.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filterCount, TODAY_FILTERS, todaySections, type TodayTagName } from '../src/lib/todayBoard';

const row = (key: string, tag: TodayTagName, campus: string, start: number) => ({
  key,
  tag,
  startMinute: start,
  endMinute: start + 60,
  campuses: [campus],
  grade: '6',
  divisions: 'A',
});

const rows = [
  row('a', 'not_taken', 'C1', 450),
  row('b', 'late', 'C1', 600),
  row('c', 'ongoing', 'C2', 600),
  row('d', 'starts', 'C2', 700),
  row('e', 'starts', 'C1', 760),
];

describe('Today status filter', () => {
  it('keeps only the chosen states but counts every state', () => {
    const b = todaySections(rows, ['C1', 'C2'], '', ['late', 'not_taken']);
    assert.deepEqual(b.sections.map((s) => s.campus), ['C1']);
    assert.deepEqual(b.sections[0]!.rows.map((r) => r.key), ['a', 'b']);
    assert.equal(b.count, 5);
    assert.deepEqual(b.total, { late: 1, not_taken: 1, ongoing: 1, starts: 2, completed: 0 });
  });

  it("'all' (default) shows everything", () => {
    const b = todaySections(rows, ['C1', 'C2']);
    assert.equal(b.sections.flatMap((s) => s.rows).length, 5);
  });

  it('combines with the campus filter', () => {
    const b = todaySections(rows, ['C1', 'C2'], 'C2', ['starts']);
    assert.deepEqual(b.sections.flatMap((s) => s.rows.map((r) => r.key)), ['d']);
    assert.equal(b.count, 2);
  });

  it('chip counts', () => {
    const { total } = todaySections(rows, ['C1', 'C2']);
    const by = Object.fromEntries(TODAY_FILTERS.map((f) => [f.id, filterCount(total, f.tags)]));
    assert.deepEqual(by, { all: 5, attention: 2, live: 1, late: 1, next: 2, not_taken: 1, done: 0 });
  });
});
