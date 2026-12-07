import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignedChoices } from '../src/lib/assignedAudience';
import { canTeachAudience } from '../src/lib/grades';

// Dec 7 (live report): grade VI on AC, CC and OC, each campus with its own
// divisions. "All campuses" showed "No divisions set up for this grade".
const master = [
  { name: 'NEWTON', campuses: ['AC'] },
  { name: 'DARWIN', campuses: ['AC'] },
  { name: 'AUSTEN', campuses: ['CC'] },
  { name: 'DICKENS', campuses: ['CC'] },
  { name: 'KEATS', campuses: ['OC'] },
  { name: 'TOLSTOY', campuses: ['OC'] },
];
const onCampus = (c: string, d: string) => master.find((m) => m.name === d)?.campuses.includes(c) ?? true;
const teacher = [
  { campus: 'AC', grade: 'VI', division: 'NEWTON' },
  { campus: 'AC', grade: 'VI', division: 'DARWIN' },
  { campus: 'CC', grade: 'VI', division: 'AUSTEN' },
  { campus: 'CC', grade: 'VI', division: 'DICKENS' },
  { campus: 'OC', grade: 'VI', division: 'KEATS' },
  { campus: 'OC', grade: 'VI', division: 'TOLSTOY' },
];

test('all campuses: every campus offers its own divisions', () => {
  const c = assignedChoices(teacher, ['AC', 'CC', 'OC'], 'VI', master);
  assert.deepEqual(c.divisions?.sort(), ['AUSTEN', 'DARWIN', 'DICKENS', 'KEATS', 'NEWTON', 'TOLSTOY']);
  assert.equal(c.allowAll, false);
  // The server accepts a mix from different campuses …
  assert.ok(canTeachAudience(teacher, ['AC', 'CC', 'OC'], 'VI', ['NEWTON', 'AUSTEN', 'KEATS'], false, onCampus));
  assert.ok(canTeachAudience(teacher, ['AC', 'CC'], 'VI', ['NEWTON', 'DICKENS'], false, onCampus));
  // … but not a division that is on none of the chosen campuses.
  assert.ok(!canTeachAudience(teacher, ['AC', 'CC'], 'VI', ['KEATS'], false, onCampus));
});

test('a campus where the teacher lacks the grade is still refused', () => {
  const t = teacher.filter((a) => a.campus !== 'OC');
  assert.ok(!canTeachAudience(t, ['AC', 'OC'], 'VI', ['NEWTON'], false, onCampus));
});

test('a division on two campuses must be taught on both', () => {
  const m2 = [{ name: 'A', campuses: ['AC', 'CC'] }, { name: 'B', campuses: ['CC'] }];
  const on2 = (c: string, d: string) => m2.find((m) => m.name === d)!.campuses.includes(c);
  const t = [
    { campus: 'AC', grade: '7', division: 'A' },
    { campus: 'CC', grade: '7', division: 'B' },
  ];
  assert.deepEqual(assignedChoices(t, ['AC', 'CC'], '7', m2).divisions, ['B']);
  assert.ok(!canTeachAudience(t, ['AC', 'CC'], '7', ['A'], false, on2));
  assert.ok(canTeachAudience(t, ['AC', 'CC'], '7', ['B'], false, on2));
});

test('whole grade on one campus, some divisions on the other', () => {
  const t = [
    { campus: 'AC', grade: 'VI', division: '*' },
    { campus: 'CC', grade: 'VI', division: 'AUSTEN' },
  ];
  const c = assignedChoices(t, ['AC', 'CC'], 'VI', master);
  assert.deepEqual(c.divisions?.sort(), ['AUSTEN', 'DARWIN', 'NEWTON']);
  assert.equal(c.allowAll, false);
  assert.ok(canTeachAudience(t, ['AC', 'CC'], 'VI', ['DARWIN', 'AUSTEN'], false, onCampus));
  assert.ok(!canTeachAudience(t, ['AC', 'CC'], 'VI', [], true, onCampus));
});
