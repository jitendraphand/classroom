import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { offCameraPage, teacherTileOrder } from '../src/lib/classSlots';
import { galleryPage } from '../src/lib/meetingGallery';

const src = (p: string) => readFileSync(join(__dirname, '../src', p), 'utf8');

test('camera-off tiles (Dec 14): free tiles after the cameras go to named camera-off students, paged', () => {
  const base = teacherTileOrder({ speaking: [], hands: ['h'], pins: [], rotation: ['c1'], pool: ['c1'], studentSlots: 5 });
  assert.deepEqual(base, ['h', 'c1']);
  const off = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const p0 = offCameraPage({ off, pinned: [], free: 5 - base.length, page: 0 });
  assert.deepEqual(p0, { ids: ['a', 'b', 'c'], page: 0, pages: 3 });
  assert.deepEqual(offCameraPage({ off, pinned: [], free: 3, page: 2 }).ids, ['g']);
  assert.equal(offCameraPage({ off, pinned: [], free: 3, page: 9 }).page, 2, 'clamped');
  // A pinned camera-off student keeps a tile on every page.
  const pinned = offCameraPage({ off, pinned: ['e', 'zz'], free: 3, page: 1 });
  assert.deepEqual(pinned, { ids: ['e', 'c', 'd'], page: 1, pages: 3 });
  assert.deepEqual(offCameraPage({ off, pinned: [], free: 0, page: 0 }), { ids: [], page: 0, pages: 1 }, 'no free tile: none');
});

test('camera-off tiles (Dec 14): classes pass camera-off students; the panel pages them', () => {
  const room = src('components/classroom/ClassroomRoom.tsx');
  assert.match(room, /afterIdentities=\{naturalSortBy\(rosterStudents\.filter\(\(p\) => !p\.camOn\)/);
  const panel = src('components/classroom/TeacherPeersFloat.tsx');
  assert.match(panel, /data-testid="offcam-pager"/);
  assert.match(panel, /pinned: pinnedIdentities,/);
});

test('staff meeting gallery (Dec 14): pins on this device keep a tile on every page', () => {
  const people = ['p', 'a', 'b', 'c', 'd', 'e'].map((id) => ({ identity: id, name: id }));
  const g0 = galleryPage({ ordered: people, pinned: ['d'], size: 3, page: 0 });
  assert.deepEqual(g0.shown.map((p) => p.identity), ['d', 'p', 'a']);
  assert.equal(g0.pages, 3);
  const g2 = galleryPage({ ordered: people, pinned: ['d'], size: 3, page: 2 });
  assert.deepEqual(g2.shown.map((p) => p.identity), ['d', 'e']);
  assert.deepEqual(galleryPage({ ordered: people, pinned: [], size: 4, page: 1 }).shown.map((p) => p.identity), ['d', 'e']);
  assert.match(src('components/classroom/MeetingGallery.tsx'), /data-testid="meeting-pin"/);
});
