import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropCause, dropLine, dropSummary, inClassElsewhere, parseDrop, type TeacherDrop } from '../src/lib/teacherLinkLogic';

test('drop causes in plain words', () => {
  assert.equal(dropCause({ kind: 'reload' }), 'Class tab closed or reloaded');
  assert.equal(dropCause({ kind: 'rejoin', offline: true }), 'Device lost internet');
  assert.equal(dropCause({ kind: 'reconnect', hidden: true, mobile: true }), 'App went to the background');
  assert.equal(dropCause({ kind: 'rejoin', reason: 'SIGNAL_CLOSE' }), 'Weak or blocked network');
  assert.equal(dropCause({ kind: 'rejoin', reason: 'SERVER_SHUTDOWN' }), 'Media server restarted');
  assert.equal(dropCause({ kind: 'reconnect' }), 'Network interruption');
});

test('drop line and summary', () => {
  const d: TeacherDrop = { at: 0, kind: 'reconnect', downMs: 12_400, offline: true, net: '4g', mobile: true };
  assert.equal(dropLine(d, () => '10:42'), '10:42 · 12 s · Device lost internet · 4g · phone/tablet');
  assert.equal(dropLine({ ...d, downMs: 300_000, net: undefined, mobile: false }, () => '10:42'), '10:42 · 5 min · Device lost internet');
  assert.equal(dropSummary([]), null);
  assert.deepEqual(dropSummary([d, d]), { count: 2, label: '2 drops' });
});

test('parseDrop rejects junk', () => {
  assert.equal(parseDrop(null), null);
  assert.equal(parseDrop('nope'), null);
  assert.equal(parseDrop('{"at":1}'), null);
  assert.equal(parseDrop('{"at":1,"downMs":2,"kind":"reload"}')?.kind, 'reload');
});

test('login warns only while the class tab is live', () => {
  const v = (status: 'connected' | 'background' | 'reconnecting' | 'away' | 'unknown') => ({ status, since: null, ageMs: null });
  assert.equal(inClassElsewhere(v('connected') as never), true);
  assert.equal(inClassElsewhere(v('background') as never), true);
  assert.equal(inClassElsewhere(v('reconnecting') as never), true);
  assert.equal(inClassElsewhere(v('away') as never), false);
  assert.equal(inClassElsewhere(v('unknown') as never), false);
});
