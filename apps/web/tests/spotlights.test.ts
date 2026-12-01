import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAX_SPOTLIGHTS, formatSpotlights, parseSpotlights, toggleSpotlight } from '../src/lib/spotlights';
import { effectiveStudentSources } from '../src/lib/livekit';

test('up to four students in the spotlight, in the teacher’s order', () => {
  assert.equal(MAX_SPOTLIGHTS, 4);
  let cur: string[] = [];
  for (const id of ['a', 'b', 'c', 'd']) cur = toggleSpotlight(cur, id, true).next;
  assert.deepEqual(cur, ['a', 'b', 'c', 'd']);
  const fifth = toggleSpotlight(cur, 'e', true);
  assert.equal(fifth.full, true);
  assert.deepEqual(fifth.next, cur);
  assert.deepEqual(toggleSpotlight(cur, 'b', false).next, ['a', 'c', 'd']);
  // An older single id still reads as one.
  assert.deepEqual(parseSpotlights('a'), ['a']);
  assert.deepEqual(parseSpotlights(formatSpotlights(['x', 'x', 'y'])), ['x', 'y']);
});

test('every spotlighted student may publish their camera', () => {
  const ctx = { teacherPresent: true, spotlightIdentities: new Set(['student_a', 'student_b']), observerActive: false };
  assert.equal(effectiveStudentSources({ identity: 'student_b', allowMic: false, allowCamera: false }, ctx).allowCamera, true);
  assert.equal(effectiveStudentSources({ identity: 'student_c', allowMic: false, allowCamera: false }, ctx).allowCamera, false);
});

test('route refuses a fifth; roster star disabled when full', () => {
  const route = readFileSync('src/app/api/rooms/[code]/spotlight/route.ts', 'utf8');
  assert.match(route, /if \(full\) return jsonError\(SPOTLIGHT_FULL, 409/);
  const roster = readFileSync('src/components/classroom/TeacherRoster.tsx', 'utf8');
  assert.match(roster, /disabled=\{!spotIds\.has\(p\.id\) && spotlights\.length >= MAX_SPOTLIGHTS\}/);
});
