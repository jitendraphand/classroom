import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STUDENT_CONNECT_FAIL_CAP, stopRetrying } from '../src/lib/rejoinPolicy';

test('Part H: a student stops after the cap, a teacher never does', () => {
  assert.equal(STUDENT_CONNECT_FAIL_CAP, 5);
  assert.equal(stopRetrying(false, 4), false);
  assert.equal(stopRetrying(false, 5), true);
  assert.equal(stopRetrying(true, 50), false);
});

test('Part H: ClassroomRoom shows the cant-connect screen; Try again resets the count', () => {
  const src = readFileSync(join(process.cwd(), 'src/components/classroom/ClassroomRoom.tsx'), 'utf8');
  assert.match(src, /stopRetrying\(isTeacher, connectFailuresRef\.current\)/);
  assert.ok(src.includes('data-testid="cant-connect"'));
  assert.match(src, /data-testid="cant-connect-retry"[\s\S]{0,200}connectFailuresRef\.current = 0;/);
});
