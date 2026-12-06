import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareValues, nextSort, sortRows } from '../src/lib/tableSort';
import { classOptionLabel, groupChanges, slotsOnDate, teacherClassesOn, teachersOnDate, weekGrid, type ViewSlot } from '../src/lib/timetableView';
import { countsSummary, todaySections, type TodayRowBase } from '../src/lib/todayBoard';

const slot = (o: Partial<ViewSlot>): ViewSlot => ({
  id: 's',
  teacherId: 't1',
  teacherName: 'Asha',
  campus: 'AIRPORT',
  grade: '6',
  divisions: ['A'],
  allDivisions: false,
  subject: 'Maths',
  weekday: 1,
  start: '10:00',
  end: '10:45',
  effectiveFrom: null,
  effectiveTo: null,
  ...o,
});

test('#120: sorting is natural, empty values last, and a second click reverses', () => {
  assert.ok(compareValues('Grade 2', 'Grade 10') < 0);
  assert.ok(compareValues('', 'A') > 0);
  assert.ok(compareValues(2, 10) < 0);
  assert.deepEqual(nextSort(null, 'name'), { key: 'name', dir: 'asc' });
  assert.deepEqual(nextSort({ key: 'name', dir: 'asc' }, 'name'), { key: 'name', dir: 'desc' });
  assert.deepEqual(nextSort({ key: 'name', dir: 'desc' }, 'grade'), { key: 'grade', dir: 'asc' });
  type R = { campus: string; time: string; grade: string };
  const rows: R[] = [
    { campus: 'B', time: '09:00', grade: '10' },
    { campus: 'A', time: '10:00', grade: '2' },
    { campus: 'A', time: '09:00', grade: '10' },
    { campus: 'A', time: '09:00', grade: '2' },
    { campus: '', time: '08:00', grade: '1' },
  ];
  const get = (r: R, k: keyof R) => r[k];
  const def: (keyof R)[] = ['campus', 'time', 'grade'];
  assert.deepEqual(
    sortRows(rows, get, null, def).map((r) => `${r.campus}${r.time}/${r.grade}`),
    ['A09:00/2', 'A09:00/10', 'A10:00/2', 'B09:00/10', '08:00/1']
  );
  // Reversed by grade; the default order breaks ties; empty campus still last within ties.
  const desc = sortRows(rows, get, { key: 'grade', dir: 'desc' }, def).map((r) => `${r.grade}${r.campus}${r.time}`);
  assert.deepEqual(desc, ['10A09:00', '10B09:00', '2A09:00', '2A10:00', '108:00']);
});

test('#119: one-off form lists teachers with classes that day, then their classes by time with a full label', () => {
  const slots = [
    slot({ id: 'a', start: '11:00', end: '11:45', subject: 'Science', grade: '7', divisions: ['B'] }),
    slot({ id: 'b' }),
    slot({ id: 'c', teacherId: 't2', teacherName: 'Bela', campuses: ['AIRPORT', 'CITY'] }),
    slot({ id: 'd', weekday: 2 }),
    slot({ id: 'e', effectiveTo: '2026-11-30' }),
  ];
  const monday = '2026-12-07';
  assert.deepEqual(slotsOnDate(slots, monday).map((s) => s.id), ['a', 'b', 'c']);
  assert.deepEqual(teachersOnDate(slots, monday), [
    { id: 't1', name: 'Asha', count: 2 },
    { id: 't2', name: 'Bela', count: 1 },
  ]);
  assert.deepEqual(teacherClassesOn(slots, monday, ''), [], 'no teacher, no classes');
  assert.deepEqual(teacherClassesOn(slots, monday, 't1').map((s) => s.id), ['b', 'a']);
  assert.equal(classOptionLabel(slots[1]!), '10:00–10:45 · Maths · 6-A · AIRPORT');
  assert.equal(classOptionLabel(slots[2]!), '10:00–10:45 · Maths · 6-A · AIRPORT, CITY');
});

test('#121: week grid has days as columns and distinct times as rows', () => {
  const g = weekGrid([slot({ id: 'x', weekday: 3, start: '09:00', end: '09:45' }), slot({ id: 'y' }), slot({ id: 'z', weekday: 3 })]);
  assert.deepEqual(g.times.map((t) => t.key), ['09:00-09:45', '10:00-10:45']);
  assert.deepEqual(g.cell(3, '10:00-10:45').map((s) => s.id), ['z']);
  assert.deepEqual(g.cell(0, '10:00-10:45'), []);
});

test('#126: both halves of a swap are one entry in the change list', () => {
  const items = groupChanges([
    { id: '1', swapGroup: null },
    { id: '2', swapGroup: 'swap_a' },
    { id: '3', swapGroup: null },
    { id: '4', swapGroup: 'swap_a' },
    { id: '5', swapGroup: 'swap_b' },
  ]);
  assert.deepEqual(
    items.map((i) => (i.type === 'swap' ? `swap:${i.rows.map((r) => r.id).join('+')}` : i.row.id)),
    ['1', '3', 'swap:2+4', '5']
  );
});

test('#118: Today tab has campus sections sorted by time, grade, division; shared classes counted once', () => {
  const row = (o: Partial<TodayRowBase>): TodayRowBase => ({ key: 'k', tag: 'starts', startMinute: 600, endMinute: 645, campuses: ['A'], grade: '6', divisions: 'A', ...o });
  const rows = [
    row({ key: '1', grade: '10', startMinute: 540 }),
    row({ key: '2', grade: '2', startMinute: 540, tag: 'ongoing' }),
    row({ key: '3', campuses: ['A', 'B'], tag: 'late' }),
    row({ key: '4', campuses: ['B'], divisions: 'B' }),
    row({ key: '5', campuses: ['B'], divisions: 'A' }),
  ];
  const all = todaySections(rows, ['B', 'A']);
  assert.deepEqual(all.sections.map((s) => s.campus), ['B', 'A'], 'campus order from the campus list');
  assert.deepEqual(all.sections[1]!.rows.map((r) => r.key), ['2', '1', '3']);
  assert.deepEqual(all.sections[0]!.rows.map((r) => r.key), ['3', '5', '4'], 'same time and grade: division A before B');
  assert.equal(all.count, 5, 'the shared class counts once');
  assert.equal(all.total.late, 1);
  assert.deepEqual(all.sections[1]!.rows.find((r) => r.key === '3')!.sharedWith, ['B']);
  assert.equal(all.sections[1]!.counts.late, 1);
  assert.equal(all.sections[0]!.counts.late, 1);
  const onlyB = todaySections(rows, ['A', 'B'], 'B');
  assert.deepEqual(onlyB.sections.map((s) => s.campus), ['B']);
  assert.equal(onlyB.count, 3);
  assert.equal(countsSummary(all.total), '1 live · 1 late · 3 later today');
});

test('#118: Today API returns campuses and per-row grade/division; page keeps the filter across refreshes', () => {
  const board = readFileSync('src/lib/adminBoard.ts', 'utf8');
  assert.match(board, /campuses: audienceCampuses\(o\)/);
  assert.match(board, /startMinute: o\.startMinute/);
  assert.match(board, /return \{ today, year, years: [^}]*campuses, classes \}/);
  const page = readFileSync('src/app/admin/page.tsx', 'utf8');
  assert.match(page, /todaySections\(rows, campuses\.map/);
  assert.doesNotMatch(page, /localStorage/, 'the campus filter is not remembered between visits');
});

test('#119 #126 #114: Substitute keeps the time, Time change only the time; swaps post to their own route', () => {
  const page = readFileSync('src/app/admin/timetable/page.tsx', 'utf8');
  assert.match(page, /<option value="SUBSTITUTE">Substitute teacher<\/option>/);
  assert.match(page, /<option value="TIME">Time change<\/option>/);
  assert.match(page, /<option value="SWAP">/);
  assert.match(page, /start: ov\.kind === 'TIME' \|\| extra \? ov\.start/);
  assert.match(page, /teacherId: ov\.kind === 'SUBSTITUTE' \|\| extra/);
  assert.match(page, /\/api\/admin\/timetable\/swap/);
  assert.match(page, /disabled=\{!ov\.fromTeacherId\}/, 'class list waits for the teacher');
  const lib = readFileSync('src/lib/timetableAdmin.ts', 'utf8');
  assert.match(lib, /Merging is not possible: /);
  assert.match(lib, /swapGroup/);
  assert.match(lib, /\$transaction/);
  const route = readFileSync('src/app/api/admin/timetable/swap/route.ts', 'utf8');
  assert.match(route, /requireAdminApi\('schedule'\)/);
});

test('#120: messages sit under their button; success fades after 6 s, errors stay', async () => {
  const fm = readFileSync('src/components/admin/FormMessage.tsx', 'utf8');
  assert.match(fm, /SUCCESS_MS = 6000/);
  assert.match(fm, /if \(msg\?\.tone !== 'ok'\) return;/);
  const page = readFileSync('src/app/admin/timetable/page.tsx', 'utf8');
  assert.match(page, /<FormMessage msg=\{slotMsg\.msg\}/);
  assert.match(page, /<FormMessage msg=\{ovMsg\.msg\}/);
  assert.doesNotMatch(page, /setNotice\(/);
});
