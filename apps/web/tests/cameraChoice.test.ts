import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cameraConstraints, cameraOptions, mirrorSelfView } from '../src/lib/cameraChoice';

const cam = (id: string, label = '') => ({ kind: 'videoinput', deviceId: id, label });

test('one camera: nothing to choose', () => {
  assert.deepEqual(cameraOptions([cam('a')], true), []);
  assert.deepEqual(cameraOptions([cam('a'), { kind: 'audioinput', deviceId: 'm', label: '' }], false), []);
});

test('phones and tablets: Front / Back', () => {
  const o = cameraOptions([cam('a'), cam('b')], true);
  assert.deepEqual(o.map((c) => c.label), ['Front camera', 'Back camera']);
  assert.deepEqual(cameraConstraints({ width: 640 }, o[1]!), { width: 640, facingMode: { ideal: 'environment' } });
  assert.equal(mirrorSelfView(o[1]!), false);
  assert.equal(mirrorSelfView(o[0]!), true);
});

test('computers: webcams by name', () => {
  const o = cameraOptions([cam('x', 'Integrated Webcam'), cam('y', 'USB Document Camera')], false);
  assert.deepEqual(o.map((c) => c.label), ['Integrated Webcam', 'USB Document Camera']);
  assert.deepEqual(cameraConstraints({}, o[1]!), { deviceId: { exact: 'y' } });
  // Unlabelled (no permission yet) still get a name.
  assert.deepEqual(cameraOptions([cam('x'), cam('y')], false).map((c) => c.label), ['Camera 1', 'Camera 2']);
});
