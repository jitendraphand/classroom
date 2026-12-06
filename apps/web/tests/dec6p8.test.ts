import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { codeChangeProblem, codesLine, labelAfterCodeChange, extraCodeProblem, MAX_CODES, MAX_EXTRA_CODES, nextAliases } from '../src/lib/codeChangeLogic';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const g6 = { id: 'g6', name: '6', aliases: [] as string[] };
const g7 = { id: 'g7', name: '7', aliases: ['VII'] };
const grades = [g6, g7];

test('codes read "VI · also 6"; at most three', () => {
  assert.equal(MAX_CODES, 3);
  assert.equal(MAX_EXTRA_CODES, 2);
  const vi = { ...g6, name: 'VI', aliases: nextAliases(g6, 'VI') };
  assert.equal(codesLine(vi), 'VI · also 6');
  assert.equal(codesLine(g6), '6');
  assert.equal(codesLine({ id: 'x', name: 'VI', aliases: ['6', 'SIX'] }), 'VI · also 6, SIX');
});

test('changing the main code is refused when it would make a 4th code', () => {
  const full = { id: 'g6', name: 'VI', aliases: ['6', 'SIX'] };
  assert.match(codeChangeProblem('grade', full, [full, g7], 'SIXTH')!, /already has 3 codes \(VI · also 6, SIX\)/);
  // Making an extra code the main one keeps three codes: allowed.
  assert.equal(codeChangeProblem('grade', full, [full, g7], '6'), null);
  assert.deepEqual(nextAliases(full, '6'), ['SIX', 'VI']);
  // With one extra, a new main code is fine (3 codes).
  const one = { id: 'g6', name: 'VI', aliases: ['6'] };
  assert.equal(codeChangeProblem('grade', one, [one, g7], 'SIXTH'), null);
});

test('adding an extra code: checks', () => {
  assert.equal(extraCodeProblem('grade', g6, grades, 'VI'), null);
  assert.match(extraCodeProblem('grade', g6, grades, '')!, /Enter/);
  assert.match(extraCodeProblem('grade', g6, grades, '6')!, /already the main code/);
  assert.match(extraCodeProblem('grade', g7, grades, 'VII')!, /already an extra code/);
  assert.match(extraCodeProblem('grade', g6, grades, '7')!, /Grade 7 already exists/);
  assert.match(extraCodeProblem('grade', g6, grades, 'VII')!, /already a code of grade 7/);
  assert.match(extraCodeProblem('campus', { id: 'c', name: 'CITY' }, [], 'ALL')!, /reserved/);
  assert.match(extraCodeProblem('division', { id: 'd', name: 'A' }, [], '*')!, /reserved/);
  const full = { id: 'g6', name: 'VI', aliases: ['6', 'SIX'] };
  assert.match(extraCodeProblem('grade', full, [full], 'SIXTH')!, /already has 3 codes/);
});

test('route, server and admin page wiring', () => {
  const route = read('src/app/api/admin/code-change/route.ts');
  assert.match(route, /requireAdminApi\('manageSchool'\)/);
  assert.match(route, /extra: z\.enum\(\['add', 'remove'\]\)/);
  assert.match(route, /forgetAliasSets\(\)/);
  const srv = read('src/lib/codeChange.ts');
  assert.match(srv, /export async function setExtraCode/);
  assert.match(srv, /still stored under/);
  assert.match(srv, /extraCodeAdded/);
  const page = read('src/app/admin/grades/page.tsx');
  assert.doesNotMatch(page, />was \{|· was /);
  assert.match(page, /function NameVsCode/);
  assert.match(page, /Edit name/);
  assert.match(page, /Make main/);
  assert.match(page, /Add extra code/);
});

test('the display name stays when the code changes', () => {
  assert.equal(labelAfterCodeChange('Grade 6', '6', 'VI'), 'Grade 6');
  assert.equal(labelAfterCodeChange('6', '6', 'VI'), 'VI');
  assert.equal(labelAfterCodeChange('Airport', 'AIRPORT', 'Airport City'), 'Airport City');
  assert.equal(labelAfterCodeChange('Grade 6', '6', 'VI', ' Class  VI '), 'Class VI');
});
