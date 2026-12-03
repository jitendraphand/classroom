import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyJoinAliases, codeChangeProblem, describeMoved, nextAliases, resolveAlias } from '../src/lib/codeChangeLogic';

const campuses = [
  { id: 'c1', name: 'AIRPORT', aliases: ['AIRPORTCAMPUS'] },
  { id: 'c2', name: 'CITY', aliases: [] },
];
const grades = [
  { id: 'g6', name: '6', aliases: ['VI'], divisions: [{ id: 'd1', name: 'MAHAVEER', aliases: ['A'] }, { id: 'd2', name: 'B' }] },
];

test('#110 old codes resolve to the current ones; current and unknown codes pass through', () => {
  assert.equal(resolveAlias(campuses, 'AIRPORTCAMPUS'), 'AIRPORT');
  assert.equal(resolveAlias(campuses, 'AIRPORT'), 'AIRPORT');
  assert.equal(resolveAlias(campuses, 'NOWHERE'), 'NOWHERE');
});

test('#110 a join with old campus, grade and division codes lands in the moved class', () => {
  const c = applyJoinAliases({ campus: 'Airport Campus', grade: 'vi', division: 'a', studentId: 'S1' }, campuses, grades);
  assert.deepEqual(c, { campus: 'AIRPORT', grade: '6', division: 'MAHAVEER', studentId: 'S1' });
  // Division aliases are per grade: "A" in another grade is untouched.
  const other = applyJoinAliases({ campus: null, grade: '7', division: 'A' }, campuses, grades);
  assert.deepEqual(other, { campus: null, grade: '7', division: 'A' });
  // Nothing to map: the same object back.
  const same = { campus: 'CITY', grade: '6', division: 'B' };
  assert.equal(applyJoinAliases(same, campuses, grades), same);
});

test('#110 collisions: another current code or another row\'s old code is refused', () => {
  assert.match(codeChangeProblem('campus', campuses[1], campuses, 'AIRPORT')!, /already exists/);
  assert.match(codeChangeProblem('campus', campuses[1], campuses, 'AIRPORTCAMPUS')!, /earlier code of campus AIRPORT/);
  assert.match(codeChangeProblem('campus', campuses[1], campuses, 'ALL')!, /reserved/);
  assert.match(codeChangeProblem('division', grades[0].divisions[1], grades[0].divisions, '*')!, /reserved/);
  assert.match(codeChangeProblem('campus', campuses[1], campuses, 'CITY')!, /already CITY/);
  // Moving back to its own earlier code is fine.
  assert.equal(codeChangeProblem('campus', campuses[0], campuses, 'AIRPORTCAMPUS'), null);
  assert.equal(codeChangeProblem('campus', campuses[1], campuses, 'TOWN'), null);
});

test('#110 aliases keep the old code and drop the new one', () => {
  assert.deepEqual(nextAliases(campuses[0], 'AIRPORTCAMPUS'), ['AIRPORT']);
  assert.deepEqual(nextAliases(campuses[1], 'TOWN'), ['CITY']);
  assert.match(describeMoved({ students: 120, timetableSlots: 8, classSessions: 0 }), /^120 student\(s\), 8 timetable slot\(s\)$/);
  assert.equal(describeMoved({ students: 0 }), 'nothing else uses it yet');
});

test('#110 every table that stores the codes is moved, in one transaction, with an audit row', () => {
  const src = readFileSync('src/lib/codeChange.ts', 'utf8');
  for (const t of ['TeacherAssignment', 'TimetableSlot', 'ScheduleOverride', 'ClassSession', 'Student', 'Division']) {
    assert.ok(src.includes(`"${t}"`), t);
  }
  assert.match(src, /\$transaction\(run/);
  assert.match(src, /codeChangeLog\.create/);
  // Joins map aliases before the campus check.
  const join = readFileSync('src/lib/studentJoinFinish.ts', 'utf8');
  assert.ok(join.indexOf('applyJoinAliases') < join.indexOf('resolveJoinCampus(claims.campus'));
  // The route is admin-only (manageSchool).
  assert.match(readFileSync('src/app/api/admin/code-change/route.ts', 'utf8'), /requireAdminApi\('manageSchool'\)/);
});
