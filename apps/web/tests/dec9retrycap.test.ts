import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  STUDENT_CONNECT_FAIL_CAP,
  STUDENT_CONNECT_GIVE_UP_MS,
  connectRetryDelayMs,
  stopRetrying,
} from '../src/lib/rejoinPolicy';

test('Part H: a student stops only after 5 failures AND 2.5 min; a teacher never does', () => {
  assert.equal(STUDENT_CONNECT_FAIL_CAP, 5);
  assert.equal(STUDENT_CONNECT_GIVE_UP_MS, 150_000);
  assert.equal(stopRetrying(false, 4, 600_000), false, 'too few failures');
  assert.equal(stopRetrying(false, 12, 149_999), false, 'too soon');
  assert.equal(stopRetrying(false, 5, 150_000), true);
  assert.equal(stopRetrying(true, 50, 3_600_000), false);
});

/**
 * Replays ClassroomRoom's loop: a connect fails after `connectMs`, onRoomError
 * counts it and either stops or rejoins after connectRetryDelayMs(failures).
 * Returns when the student gives up and how many connects they made.
 */
function giveUp(connectMs: number, rand: number): { atMs: number; connects: number } {
  let t = 0;
  let failures = 0;
  let firstFailAt = 0;
  for (;;) {
    t += connectMs; // this connect fails
    failures += 1;
    if (failures === 1) firstFailAt = t;
    if (stopRetrying(false, failures, t - firstFailAt)) return { atMs: t, connects: failures };
    t += connectRetryDelayMs(failures, () => rand);
    assert.ok(failures < 100, 'never gives up');
  }
}

test('Part H: refused-at-once connects no longer give up after 15–30 s (bug fixed Dec 9)', () => {
  for (const rand of [0, 0.5, 1]) {
    const r = giveUp(50, rand);
    assert.ok(r.atMs >= STUDENT_CONNECT_GIVE_UP_MS, `gave up at ${r.atMs} ms`);
    assert.ok(r.atMs <= STUDENT_CONNECT_GIVE_UP_MS + 46_000, `gave up at ${r.atMs} ms`);
    // Still backs off: 8–12 connects, at most one every ~22 s at the end.
    assert.ok(r.connects >= 6 && r.connects <= 12, `${r.connects} connects`);
  }
});

test('Part H: timed-out connects (20 s each) end at about 2.5–3.5 min', () => {
  for (const rand of [0, 1]) {
    const r = giveUp(20_000, rand);
    assert.ok(r.atMs >= 150_000 && r.atMs <= 210_000, `gave up at ${r.atMs} ms`);
  }
});

test('Part H: ClassroomRoom times the run from its first failure; Try again resets the count', () => {
  const src = readFileSync(join(process.cwd(), 'src/components/classroom/ClassroomRoom.tsx'), 'utf8');
  assert.match(src, /if \(connectFailuresRef\.current === 1\) firstConnectFailAtRef\.current = Date\.now\(\);/);
  assert.match(src, /stopRetrying\(isTeacher, connectFailuresRef\.current, failingForMs\)/);
  assert.ok(src.includes('data-testid="cant-connect"'));
  assert.match(src, /data-testid="cant-connect-retry"[\s\S]{0,200}connectFailuresRef\.current = 0;/);
  assert.match(src, /const onRoomConnected = useCallback\(\(\) => \{[\s\S]{0,120}connectFailuresRef\.current = 0;/);
});
