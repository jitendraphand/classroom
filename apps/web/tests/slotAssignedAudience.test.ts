import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { assignedChoices } from '../src/lib/assignedAudience';
import { canTeachAudience } from '../src/lib/grades';

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

const A = [
  { campus: 'MAIN', grade: '7', division: 'A' },
  { campus: 'MAIN', grade: '7', division: 'B' },
  { campus: 'MAIN', grade: '8', division: '*' },
  { campus: 'NORTH', grade: '7', division: 'A' },
  { campus: 'NORTH', grade: '8', division: '*' },
];

test('slot choices: only the assigned campuses and grades', () => {
  const c = assignedChoices(A, [], '');
  assert.deepEqual(c.campuses.sort(), ['MAIN', 'NORTH']);
  assert.deepEqual(c.grades.sort(), ['7', '8']);
  assert.equal(assignedChoices([], [], '').campuses.length, 0);
});

test('slot choices: divisions are the ones assigned in every chosen campus', () => {
  const main = assignedChoices(A, ['MAIN'], '7');
  assert.deepEqual(main.divisions?.sort(), ['A', 'B']);
  assert.equal(main.allowAll, false);
  const both = assignedChoices(A, ['MAIN', 'NORTH'], '7');
  assert.deepEqual(both.divisions, ['A']);
  // Every choice the pickers offer passes the server rule.
  assert.ok(canTeachAudience(A, ['MAIN', 'NORTH'], '7', both.divisions!, false));
  assert.ok(!canTeachAudience(A, ['MAIN', 'NORTH'], '7', ['B'], false));
});

test('slot choices: whole-grade assignment allows All divisions and any division', () => {
  const c = assignedChoices(A, ['MAIN', 'NORTH'], '8');
  assert.equal(c.allowAll, true);
  assert.equal(c.divisions, undefined);
  assert.ok(canTeachAudience(A, ['MAIN', 'NORTH'], '8', [], true));
});

test('slot choices: a grade must be assigned in every chosen campus', () => {
  const B = [
    { campus: 'MAIN', grade: '7', division: 'A' },
    { campus: 'NORTH', grade: '9', division: 'A' },
  ];
  assert.deepEqual(assignedChoices(B, ['MAIN', 'NORTH'], '').grades, []);
  assert.deepEqual(assignedChoices(B, ['MAIN'], '').grades, ['7']);
});

test('server: weekly slots are checked against the teacher assignments; unchanged rows are not', () => {
  const admin = src('lib/timetableAdmin.ts');
  const v = admin.slice(admin.indexOf('async function validateSlot'), admin.indexOf('export async function createSlot'));
  assert.match(v, /getTeacherAssignments\(teacher\.id\)/);
  assert.match(v, /canTeachAudience\(assignments, audienceCampuses\(input\)/);
  assert.match(v, /!existing \|\| !sameAudience\(existing, input\) \|\| existing\.teacherId !== input\.teacherId/);
  assert.match(v, /one-off extra class/);
});

test('admin page: the weekly form is limited, the one-off extra form is not', () => {
  const page = src('app/admin/timetable/page.tsx');
  const slotForm = page.slice(page.indexOf('onSubmit={(e) => void saveSlot(e)}'), page.indexOf('<span className="label">Subject</span>'));
  assert.match(slotForm, /only=\{slotChoices\.campuses\}/);
  assert.match(slotForm, /only=\{slotChoices\.grades\}/);
  assert.match(slotForm, /only=\{slotChoices\.divisions\}/);
  assert.match(slotForm, /allowAll=\{slotChoices\.allowAll\}/);
  assert.match(slotForm, /Choose a teacher first/);
  const extra = page.slice(page.indexOf('value={ov.campuses.length'), page.indexOf('value={ov.campuses.length') + 1200);
  assert.doesNotMatch(extra, /only=/);
});

test('share toolbar: no hands button; roster carries the raised-hand count', () => {
  const hud = src('components/classroom/TeacherShareHud.tsx');
  assert.doesNotMatch(hud, /case 'hands':|aria-label="Raised hands"/);
  assert.match(hud, /data-testid="hud-hands-count"/);
});

test('share notices: no second banner over the share controls, and they fade', () => {
  const room = src('components/classroom/ClassroomRoom.tsx');
  assert.match(room, /hudNotice && isTeacher && !hudOpen && !\(screenOn && !wbOpen\)/);
  assert.match(room, /setTimeout\(\(\) => setHudNotice\(''\), HUD_NOTICE_MS\)/);
});
