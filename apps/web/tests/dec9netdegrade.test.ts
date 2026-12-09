import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  NET_STEP_DOWN_MS,
  NET_STEP_UP_MS,
  NET_STEP_UP_MAX_MS,
  NET_WARMUP_MS,
  NET_SETTLE_MS,
  badReasons,
  initialNetState,
  netActions,
  netNotice,
  stepNet,
  type NetSample,
  type NetState,
} from '../src/lib/netDegrade';

const src = (p: string) => readFileSync(join(__dirname, '..', 'src', p), 'utf8');

// Dec 9, Part G4: the teacher's media steps down on a slow network and back up
// when it recovers. Measured locally by throttling only the teacher's upload
// (tc + iptables CLASSIFY on the teacher browser's user).

const good = (at: number): NetSample => ({ at, connected: true, lkQuality: 'excellent', camBandwidthLimited: false, upLoss: 0, rttMs: 40, downLoss: 0 });
const bad = (at: number): NetSample => ({ ...good(at), upLoss: 0.3, rttMs: 1200 });

/** Feed samples every 2 s from `from` to `to`. */
function run(st: NetState, from: number, to: number, mk: (at: number) => NetSample): NetState {
  for (let t = from; t <= to; t += 2000) st = stepNet(st, mk(t));
  return st;
}

test('ignored while warming up after a connect', () => {
  const st = run(initialNetState(), 0, NET_WARMUP_MS - 2000, bad);
  assert.equal(st.level, 0);
});

test('steps down one level per stretch of bad samples, to 3 at most', () => {
  let st = run(initialNetState(), 0, NET_WARMUP_MS, good);
  const t0 = NET_WARMUP_MS + 2000;
  st = run(st, t0, t0 + NET_STEP_DOWN_MS, bad);
  assert.equal(st.level, 1);
  st = run(st, t0 + NET_STEP_DOWN_MS + 2000, t0 + 2 * NET_STEP_DOWN_MS, bad);
  assert.equal(st.level, 2, 'never skips a level');
  st = run(st, t0 + 2 * NET_STEP_DOWN_MS + 2000, t0 + 10 * NET_STEP_DOWN_MS, bad);
  assert.equal(st.level, 3);
});

test('steps up after a good stretch; a relapse doubles the wait', () => {
  let st: NetState = { ...initialNetState(2), connectedAt: 0 };
  const t0 = NET_WARMUP_MS;
  st = run(st, t0, t0 + NET_STEP_UP_MS, good);
  assert.equal(st.level, 1);
  const upAt = st.lastUpAt!;
  // Bad again right away (past the settle time only loss/RTT count anyway).
  st = run(st, upAt + 2000, upAt + 2000 + NET_STEP_DOWN_MS, bad);
  assert.equal(st.level, 2);
  assert.equal(st.upWaitMs, Math.min(NET_STEP_UP_MAX_MS, NET_STEP_UP_MS * 2));
});

test('a drop of our own keeps the level and restarts the clocks', () => {
  const st = stepNet({ ...initialNetState(2), connectedAt: 0, badSince: 5 }, { ...bad(60_000), connected: false });
  assert.equal(st.level, 2);
  assert.equal(st.connectedAt, null);
  assert.equal(st.badSince, null);
});

test('LiveKit "poor" counts only while the camera is untouched; ramp-up signals wait out the settle time', () => {
  const poor: NetSample = { ...good(0), lkQuality: 'poor' };
  assert.deepEqual(badReasons(poor, 0), ['lk-poor']);
  assert.deepEqual(badReasons(poor, 2), [], 'LiveKit rates disabled layers as poor');
  const ramp: NetSample = { ...good(0), lkQuality: 'poor', camBandwidthLimited: true };
  assert.deepEqual(badReasons(ramp, 1, true), [], 'settling after a step up');
  assert.ok(badReasons({ ...ramp, upLoss: 0.2 }, 1, true).length === 1, 'real loss still counts');
  assert.ok(NET_SETTLE_MS >= 25_000, 'the browser estimate took ~25 s to recover in the test');
});

test('each level keeps voice, board and share; notices say what happened', () => {
  assert.deepEqual(netActions(0), { studentVideosOff: false, cameraLowOnly: false, cameraPaused: false });
  assert.deepEqual(netActions(1), { studentVideosOff: true, cameraLowOnly: false, cameraPaused: false });
  assert.deepEqual(netActions(2), { studentVideosOff: true, cameraLowOnly: true, cameraPaused: false });
  assert.deepEqual(netActions(3), { studentVideosOff: true, cameraLowOnly: true, cameraPaused: true });
  assert.equal(netNotice(0), null);
  for (const l of [2, 3] as const) assert.match(netNotice(l)!, /Voice, board and screen share continue/);
  assert.match(netNotice(1)!, /Student videos are paused/);
});

test('TeacherNetGuard wiring', () => {
  const room = src('components/classroom/ClassroomRoom.tsx');
  assert.match(room, /\{isTeacher && <TeacherNetGuard \/>\}/);
  const g = src('components/classroom/TeacherNetGuard.tsx');
  assert.match(g, /data-testid="teacher-net-notice"/);
  // Camera steps go through the shared publish queue and keep the publication.
  assert.match(g, /enqueueLocalPublish\(/);
  assert.match(g, /setPublishingQuality\(VideoQuality\.LOW\)/);
  assert.match(g, /pauseUpstream\(\)/);
  assert.doesNotMatch(g, /unpublishTrack/);
  // Stale stats of a stopped layer must not count.
  assert.match(g, /roundTripTimeMeasurements/);
  // Paused student videos go back to adaptive stream, not "always on".
  assert.match(g, /requestedDisabled = undefined/);
  // Hidden tab (sharing another window): worker timer.
  assert.match(g, /startTicker\(/);
  assert.doesNotMatch(g, /TMPNET/);
});

// ---- G5: board changes made offline are kept and sent on reconnect ----

test('WhiteboardHost: an unsent change marks the board owed; the whole board goes out when connected', () => {
  const s = src('components/classroom/Whiteboard.tsx');
  const pub = s.slice(s.indexOf('const publish = useCallback('), s.indexOf('const sendSnapshot = useCallback('));
  // Offline: stop trying (no 1.6 s retry then drop) and owe a resync.
  assert.match(pub, /if \(room\.state !== ConnectionState\.Connected\) break;/);
  assert.match(pub, /resyncRef\.current = true;/);
  // A fresh mount owes the board too (rejoin with a slow connect).
  assert.match(s, /const resyncRef = useRef\(true\);/);
  // Resync on every connection change, with a 2 s safety check, and refresh the server copy.
  assert.match(s, /room\.on\(RoomEvent\.ConnectionStateChanged, onState\)/);
  assert.match(s, /action: 'snap', packets: packetsToB64\(packets\)/);
  assert.match(s, /data-testid="wb-offline"/);
});
