import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { startClassSchema } from '../src/lib/teacherStartSchema';
import { audiencesOverlap } from '../src/lib/grades';
import { APP_NAME } from '../src/hooks/useDocumentTitle';

const src = (p: string) => readFileSync(`src/${p}`, 'utf8');

test('#94 product name is e-Gurukul everywhere a title is built', () => {
  assert.equal(APP_NAME, 'e-Gurukul');
  assert.match(src('app/layout.tsx'), /default: 'e-Gurukul', template: '%s · e-Gurukul'/);
  assert.match(src('components/layout/AppHeader.tsx'), /\/brand\/gurukul-mark\.png/);
  assert.match(src('components/layout/AppHeader.tsx'), /bg-white/);
  for (const f of ['brand/gurukul-logo.png', 'brand/gurukul-mark.png', 'brand/icon-256.png', 'apple-touch-icon.png'])
    assert.ok(existsSync(`public/${f}`), f);
  assert.ok(!existsSync('public/favicon.svg'), 'old "C" favicon removed');
});

test('#90 extra-class start can ask about the open timetabled class', () => {
  const body = startClassSchema.parse({ kind: 'adhoc', grade: '6', campuses: ['X'], divisions: ['A'], checkTimetable: true });
  assert.equal(body.kind === 'adhoc' && body.checkTimetable, true);
  // Older apps send no flag: no question, same behaviour as before.
  const old = startClassSchema.parse({ kind: 'adhoc', grade: '6', campus: 'X', divisions: ['A'] });
  assert.equal(old.kind === 'adhoc' && old.checkTimetable, undefined);
  const cs = src('lib/classSessions.ts');
  assert.match(cs, /if \(input\.checkTimetable\) \{/);
  assert.match(cs, /phaseOf\(o, now, early\) === 'open' && audiencesOverlap\(o, audience\)/);
  assert.match(cs, /This is your \$\{match\.startLabel\} \$\{match\.subject\} class\. Open it instead\?/);
  assert.match(src('app/api/teacher/sessions/start/route.ts'), /timetableMatch: e\.match/);
  const dash = src('app/teacher/dashboard/page.tsx');
  assert.match(dash, /checkTimetable: true/);
  assert.match(dash, /checkTimetable: false/);
  assert.match(dash, /kind: 'scheduled', key \}/);
});

test('#90 overlap: same grade and a shared campus and division', () => {
  const slot = { campus: 'AIRPORT', grade: '6', divisions: ['A', 'B'], allDivisions: false };
  assert.ok(audiencesOverlap(slot, { campus: 'AIRPORT', grade: '6', divisions: ['B'], allDivisions: false }));
  assert.ok(!audiencesOverlap(slot, { campus: 'AIRPORT', grade: '6', divisions: ['C'], allDivisions: false }));
  assert.ok(!audiencesOverlap(slot, { campus: 'AIRPORT', grade: '7', divisions: ['A'], allDivisions: false }));
  assert.ok(!audiencesOverlap(slot, { campus: 'CITY', grade: '6', divisions: ['A'], allDivisions: false }));
});

// ------------------------------------------------------------ #89 merge
import { mergeProblem, occurrencesOn, weekdayOf, type OverrideLike, type SlotLike } from '../src/lib/schedule';

const DATE = '2026-12-07';
const slot = (id: string, teacherId: string, div: string, start: number, end: number, campus = 'AIRPORT', grade = '6'): SlotLike => ({
  id, teacherId, subject: `S-${id}`, weekday: weekdayOf(DATE), startMinute: start, endMinute: end,
  effectiveFrom: null, effectiveTo: null, campus, campuses: [campus], grade, divisions: [div], allDivisions: false,
});
const merge = (slotId: string, teacherId: string, into: string): OverrideLike => ({
  id: `ov-${slotId}`, kind: 'MODIFY', date: DATE, slotId, teacherId, campus: null, grade: null, divisions: [],
  allDivisions: false, subject: null, startMinute: null, endMinute: null, note: null, mergeIntoKey: into,
});
const TZ = 'Asia/Kolkata';

test('#89 a merged class joins the substitute\'s class and disappears on its own', () => {
  const slots = [slot('a', 'T1', 'A', 600, 645), slot('b', 'T2', 'B', 600, 645)];
  const occs = occurrencesOn(DATE, slots, [merge('a', 'T2', `slot:b:${DATE}`)], TZ);
  assert.equal(occs.length, 1);
  const b = occs[0]!;
  assert.equal(b.teacherId, 'T2');
  assert.deepEqual(b.divisions, ['A', 'B']);
  assert.equal(b.mergedFrom?.[0]?.originalTeacherId, 'T1');
  assert.equal(b.mergedFrom?.[0]?.subject, 'S-a');
});

test('#89 merging across campuses covers both campuses', () => {
  const slots = [slot('a', 'T1', 'A', 600, 645, 'CITY'), slot('b', 'T2', 'B', 590, 650, 'AIRPORT')];
  const [b] = occurrencesOn(DATE, slots, [merge('a', 'T2', `slot:b:${DATE}`)], TZ);
  assert.deepEqual(b!.campuses, ['AIRPORT', 'CITY']);
});

test('#89 several classes merge into one; removing the change restores both', () => {
  const slots = [slot('a', 'T1', 'A', 600, 645), slot('c', 'T3', 'C', 600, 645), slot('b', 'T2', 'B', 600, 645)];
  const occs = occurrencesOn(DATE, slots, [merge('a', 'T2', `slot:b:${DATE}`), merge('c', 'T2', `slot:b:${DATE}`)], TZ);
  assert.equal(occs.length, 1);
  assert.deepEqual(occs[0]!.divisions, ['A', 'B', 'C']);
  assert.equal(occurrencesOn(DATE, slots, [], TZ).length, 3);
});

test('#89 a merge that no longer fits leaves the class standing with the substitute', () => {
  // Target cancelled: the class is held on its own by the substitute.
  const slots = [slot('a', 'T1', 'A', 600, 645), slot('b', 'T2', 'B', 600, 645)];
  const cancel: OverrideLike = { ...merge('b', 'T2', ''), id: 'cx', kind: 'CANCEL', teacherId: null, mergeIntoKey: null };
  const occs = occurrencesOn(DATE, slots, [merge('a', 'T2', `slot:b:${DATE}`), cancel], TZ);
  assert.equal(occs.length, 1);
  assert.equal(occs[0]!.key, `slot:a:${DATE}`);
  assert.equal(occs[0]!.teacherId, 'T2');
});

test('#89 merge rules: same grade, whole time covered', () => {
  const part = { date: DATE, grade: '6', startMinute: 600, endMinute: 645, key: 'p' };
  assert.equal(mergeProblem(part, { ...part, key: 't' }), null);
  assert.equal(mergeProblem(part, { ...part, key: 't', startMinute: 590, endMinute: 660 }), null);
  assert.match(mergeProblem(part, { ...part, key: 't', grade: '7' })!, /same grade/);
  assert.match(mergeProblem(part, { ...part, key: 't', endMinute: 630 })!, /whole time/);
  assert.match(mergeProblem(part, { ...part, key: 't', startMinute: 610 })!, /whole time/);
  assert.match(mergeProblem(part, null)!, /not on the timetable/);
});

// ------------------------------------------------------------ #88 divisions per campus
import { activeOptions, divisionOnCampuses, teacherGradeChoices, type MasterGrade } from '../src/lib/gradeMasterLogic';
import { divisionsForCampus } from '../src/lib/joinDivisions';
import { addAssignments } from '../src/lib/assignmentPick';

const g7: MasterGrade = {
  id: 'g7', name: '7', label: 'Grade 7', sortOrder: 1, active: true,
  divisions: [
    { id: 'a', name: 'A', label: 'A', active: true, campuses: ['AIRPORT'] },
    { id: 'b', name: 'B', label: 'B', active: true, campuses: ['CITY'] },
    { id: 'c', name: 'C', label: 'C', active: true, campuses: [] },
  ],
};

test('#88 a division shows only on its campuses; unset ones show everywhere', () => {
  const names = (cs: string[] | null) => g7.divisions.filter((d) => divisionOnCampuses(d, cs)).map((d) => d.name);
  assert.deepEqual(names(['AIRPORT']), ['A', 'C']);
  assert.deepEqual(names(['CITY']), ['B', 'C']);
  assert.deepEqual(names(['AIRPORT', 'CITY']), ['A', 'B', 'C']);
  assert.deepEqual(names(null), ['A', 'B', 'C']);
  const opts = activeOptions([g7])[0]!.divisions;
  assert.deepEqual(opts[0], { name: 'A', label: 'A', campuses: ['AIRPORT'] });
  assert.deepEqual(opts[2], { name: 'C', label: 'C' });
});

test('#88 join form lists the chosen campus divisions', () => {
  const list = [{ name: 'A', label: 'A', campuses: ['AIRPORT'] }, { name: 'B', label: 'B', campuses: ['CITY'] }, { name: 'C', label: 'C' }];
  assert.deepEqual(divisionsForCampus(list, 'AIRPORT').map((d) => d.name), ['A', 'C']);
  assert.deepEqual(divisionsForCampus(list, '').map((d) => d.name), ['A', 'B', 'C']);
});

test('#88 whole-grade teacher gets that campus divisions for extra classes', () => {
  const [choice] = teacherGradeChoices([{ campus: 'CITY', grade: '7', division: '*' }], [g7]);
  assert.deepEqual(choice!.divisions.map((d) => d.name), ['B', 'C']);
});

test('#88 adding assignments skips a division on a campus without it', () => {
  const on = (c: string, d: string) => divisionOnCampuses(g7.divisions.find((x) => x.name === d)!, [c]);
  const out = addAssignments([], ['AIRPORT', 'CITY'], '7', { all: false, divisions: ['A', 'C'] }, on);
  assert.deepEqual(out.map((a) => `${a.campus}-${a.division}`).sort(), ['AIRPORT-A', 'AIRPORT-C', 'CITY-C']);
});

test('#88 migration adds the column with an empty default (nothing guessed)', () => {
  const sql = readFileSync('prisma/migrations/20261203130000_division_campuses/migration.sql', 'utf8');
  assert.match(sql, /ALTER TABLE "Division" ADD COLUMN\s+"campuses" TEXT\[\] DEFAULT ARRAY\[\]::TEXT\[\];/);
  assert.doesNotMatch(sql, /UPDATE|DELETE|INSERT/);
});
