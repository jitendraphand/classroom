import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keptMicAfterPrivate } from '../src/lib/staffTalkLogic';

test('after a private talk the class hears the teacher only if the mic was on and still is', () => {
  assert.equal(keptMicAfterPrivate(true, true), true);
  assert.equal(keptMicAfterPrivate(true, false), false); // muted during the talk: stays muted
  assert.equal(keptMicAfterPrivate(false, true), false); // forced on for the admin only: off again
  assert.equal(keptMicAfterPrivate(false, false), false);
});
