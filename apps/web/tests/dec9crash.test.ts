import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyDrawReqPush, applyHandPush } from '../src/lib/realtimePackets';

// Dec 8 class night: "Cannot read properties of undefined (reading 'map')" /
// "e.admitted.map" on student pages when a hand or draw signal arrived while
// the held state had no roster list.
test('hand signal on a state without the roster list does not throw', () => {
  const s = { me: { id: 'a' }, raisedHands: [] as string[] } as { me: { id: string }; admitted?: { id: string }[]; raisedHands?: string[] };
  const out = applyHandPush(s, 'a', true);
  assert.deepEqual(out.raisedHands, ['a']);
  assert.deepEqual(out.admitted, []);
});

test('draw-request signal on a state without the roster list does not throw', () => {
  const s = { me: { id: 'a' } } as { me: { id: string }; admitted?: { id: string; drawRequested?: boolean }[]; drawRequestCount?: number };
  const out = applyDrawReqPush(s, 'b', true);
  assert.equal(out.drawRequestCount, 0);
});

test('with a roster, hand signals still update the row', () => {
  const s: { me: null; admitted: { id: string; handRaised?: boolean }[] } = { me: null, admitted: [{ id: 'a' }, { id: 'b' }] };
  const out = applyHandPush(s, 'b', true);
  assert.equal(out.admitted?.find((p) => p.id === 'b')?.handRaised, true);
});
