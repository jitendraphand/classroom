import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BEAT_FRESH_MS,
  RECONNECT_WINDOW_MS,
  teacherLinkStatus,
  teacherStatusLabel,
  type TeacherBeat,
} from '../src/lib/teacherLinkLogic';
import { handlePresenceEvent, type PresenceDeps } from '../src/lib/teacherPresenceLogic';

const NOW = 1_000_000_000;
const beat = (ago: number, b: Partial<TeacherBeat> = {}): TeacherBeat => ({ at: NOW - ago, st: 'connected', hidden: false, mobile: false, ...b });

test('fresh beat: connected, even if one SFU snapshot misses the teacher', () => {
  const v = teacherLinkStatus({ now: NOW, beat: beat(1000), link: null, sfu: false });
  assert.equal(v.status, 'connected');
});

test('teacher tab reconnecting shows Reconnecting with seconds', () => {
  const v = teacherLinkStatus({ now: NOW, beat: beat(1000, { st: 'reconnecting' }), link: { up: true, at: NOW - 60_000 }, sfu: true });
  assert.equal(v.status, 'reconnecting');
  assert.equal(teacherStatusLabel(v), 'Teacher reconnecting · 1s');
});

test('visible tab stopped beating: Reconnecting, then link decides', () => {
  const stale = beat(BEAT_FRESH_MS + 2000);
  assert.equal(teacherLinkStatus({ now: NOW, beat: stale, link: { up: true, at: NOW - 60_000 }, sfu: true }).status, 'reconnecting');
  const old = beat(RECONNECT_WINDOW_MS + 5000);
  assert.equal(teacherLinkStatus({ now: NOW, beat: old, link: { up: true, at: NOW - 60_000 }, sfu: true }).status, 'connected');
});

test('hidden desktop tab (sharing another window) stays Connected while the link is up', () => {
  const v = teacherLinkStatus({ now: NOW, beat: beat(15_000, { hidden: true }), link: { up: true, at: NOW - 60_000 }, sfu: true });
  assert.equal(v.status, 'connected');
});

test('phone/tablet in background: Background', () => {
  const v = teacherLinkStatus({ now: NOW, beat: beat(1000, { hidden: true, mobile: true }), link: { up: true, at: NOW - 60_000 }, sfu: true });
  assert.equal(v.status, 'background');
});

test('connection dropped: Reconnecting for the window, then Away since the drop', () => {
  const link = { up: false, at: NOW - 5000 };
  assert.equal(teacherLinkStatus({ now: NOW, beat: null, link, sfu: false }).status, 'reconnecting');
  const later = { up: false, at: NOW - RECONNECT_WINDOW_MS - 1000 };
  const v = teacherLinkStatus({ now: NOW, beat: null, link: later, sfu: false });
  assert.equal(v.status, 'away');
  assert.equal(v.since, later.at);
  assert.match(teacherStatusLabel(v), /^Teacher away since \d\d:\d\d$/);
});

test('Leave pressed: Away at once; a rejoin clears it', () => {
  const left = beat(500, { st: 'left' });
  assert.equal(teacherLinkStatus({ now: NOW, beat: left, link: { up: true, at: NOW - 60_000 }, sfu: true }).status, 'away');
  assert.equal(teacherLinkStatus({ now: NOW, beat: left, link: { up: true, at: NOW - 100 }, sfu: true }).status, 'connected');
});

test('no webhook record: SFU list decides; nothing known: unknown / not connected', () => {
  assert.equal(teacherLinkStatus({ now: NOW, beat: null, link: null, sfu: true }).status, 'connected');
  assert.equal(teacherLinkStatus({ now: NOW, beat: null, link: null, sfu: null }).status, 'unknown');
  const never = teacherLinkStatus({ now: NOW, beat: null, link: null, sfu: false });
  assert.equal(never.status, 'away');
  assert.equal(teacherStatusLabel(never), 'Teacher not connected');
});

test('webhook records the link right away (no grace) on teacher leave and join', async () => {
  const links: boolean[] = [];
  const deps: PresenceDeps = {
    findRoom: async () => ({ code: 'ABC', sessionId: 's1', status: 'LIVE' }),
    listParticipants: async () => [],
    isTeacherPresent: async () => true,
    recordPresence: async () => undefined,
    applyStudentMicLock: async () => undefined,
    deferAbsence: () => undefined,
    recordGrace: async () => undefined,
    recordLink: async (_r, up) => void links.push(up),
  };
  const room = { name: 'classroom_ABC_s1' };
  const t = { identity: 'teacher_x_ABC', sid: 'PA_1' };
  await handlePresenceEvent({ event: 'participant_left', room, participant: t }, deps);
  await handlePresenceEvent({ event: 'participant_joined', room, participant: t }, deps);
  await handlePresenceEvent({ event: 'room_finished', room }, deps);
  assert.deepEqual(links, [false, true, false]);
});

test('tab closed or reloading: Reconnecting at once, Away after the window, Connected when back', () => {
  const closing = beat(2000, { st: 'closing', hidden: true });
  const up = { up: true, at: NOW - 60_000 };
  assert.equal(teacherLinkStatus({ now: NOW, beat: closing, link: up, sfu: true }).status, 'reconnecting');
  const old = beat(RECONNECT_WINDOW_MS + 1000, { st: 'closing' });
  assert.equal(teacherLinkStatus({ now: NOW, beat: old, link: up, sfu: true }).status, 'away');
  assert.equal(teacherLinkStatus({ now: NOW, beat: closing, link: { up: true, at: NOW - 500 }, sfu: true }).status, 'connected');
});
