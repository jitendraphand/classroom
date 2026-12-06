import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { teacherTileOrder } from '../src/lib/classSlots';
import { videoPageLayout } from '../src/lib/videoPages';
import { decodeCameraPacket, cameraAnswerNote } from '../src/lib/cameraAsk';

test('#117: speakers → raised hands → pins → page order; cut from the end', () => {
  const out = teacherTileOrder({
    speaking: ['s1'],
    hands: ['h2', 'h1'],
    pins: ['p1'],
    rotation: ['a', 'b', 'p1', 'h1'],
    pool: ['a', 'b', 'p1', 'h1'],
    studentSlots: 5,
  });
  assert.deepEqual(out, ['s1', 'h2', 'h1', 'p1', 'a']);
  assert.deepEqual(teacherTileOrder({ speaking: ['s1'], hands: ['h1'], pins: ['p1'], rotation: ['a'], pool: ['a', 'p1'], studentSlots: 2 }), ['s1', 'h1']);
});

test('#117: a raised hand with the camera off still gets a (blank) tile; others need a live camera', () => {
  const out = teacherTileOrder({ speaking: [], hands: ['h'], pins: [], rotation: ['x', 'y'], pool: ['y'], studentSlots: 3 });
  assert.deepEqual(out, ['h', 'y']);
});

test('#117: server visible list puts raised hands (camera on) first, on every page', () => {
  const c = (identity: string, name: string, camOn = true) => ({ identity, name, camOn });
  const candidates = [c('a', 'A'), c('b', 'B'), c('c', 'C'), c('d', 'D'), c('e', 'E', false)];
  const l = videoPageLayout({ candidates, teacherPins: [{ identity: 'b', pinnedAt: 1 }], max: 3, page: 0, hands: ['d', 'e'] });
  assert.deepEqual(l.visible, ['d', 'b', 'a']);
  const p2 = videoPageLayout({ candidates, teacherPins: [{ identity: 'b', pinnedAt: 1 }], max: 3, page: 1, hands: ['d'] });
  assert.deepEqual(p2.visible, ['d', 'b', 'c']);
  // No hands: unchanged behaviour.
  assert.deepEqual(videoPageLayout({ candidates, teacherPins: [], max: 2, page: 0 }).visible, ['a', 'b']);
});

test('#116: camera request packets are validated', () => {
  assert.deepEqual(decodeCameraPacket({ v: 1, type: 'camera-ask', participantId: 'p', until: 5 }), { v: 1, type: 'camera-ask', participantId: 'p', until: 5 });
  assert.equal(decodeCameraPacket({ v: 1, type: 'camera-answer', participantId: 'p', answer: 'force-on' }), null);
  assert.equal(decodeCameraPacket({ v: 1, type: 'camera-ask', participantId: '', until: 5 }), null);
  assert.match(cameraAnswerNote('Diya', 'stayed'), /keep their camera off/);
});

test('#111 #112 #116: every tile uses the control row; the camera is never switched on remotely', () => {
  for (const f of ['TeacherPeersFloat', 'SpotlightFloat', 'TeacherCameraFloat', 'ClassroomRoom']) {
    const src = readFileSync(`src/components/classroom/${f}.tsx`, 'utf8');
    assert.match(src, /<TileBar /, f);
    assert.doesNotMatch(src, /<MicBadge /, f);
  }
  const room = readFileSync('src/components/classroom/ClassroomRoom.tsx', 'utf8');
  assert.match(room, /TileControlsProvider value=\{tileView\}/);
  assert.match(room, /data-testid="camera-ask"/);
  const ask = readFileSync('src/app/api/rooms/[code]/camera-ask/route.ts', 'utf8');
  assert.doesNotMatch(ask, /setCameraEnabled|canPublish: true/);
});
