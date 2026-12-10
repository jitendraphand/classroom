import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  NET_CAM_BW_MS,
  NET_STEP_DOWN_MS,
  NET_STEP_UP_MS,
  NET_STEP_UP_MAX_MS,
  NET_WARMUP_MS,
  NET_SETTLE_MS,
  badReasons,
  initialNetState,
  netActions,
  netLevelOf,
  netNotice,
  stepNet,
  type NetSample,
  type NetState,
} from '../src/lib/netDegrade';

const src = (p: string) => readFileSync(join(__dirname, '..', 'src', p), 'utf8');

// Teacher's media steps down on a slow network and back up when it recovers.
// Dec 9 (Part G4) measured locally by throttling only the teacher's upload;
// Dec 10 reworked from production logs: two tracks (upload: teacher camera;
// download: student videos), no LiveKit "poor", camera-limited needs 15 s.

const good = (at: number): NetSample => ({ at, connected: true, camBandwidthLimited: false, upLoss: 0, rttMs: 40, downLoss: 0 });
const badUp = (at: number): NetSample => ({ ...good(at), upLoss: 0.3, rttMs: 1200 });
const badDown = (at: number): NetSample => ({ ...good(at), downLoss: 0.2 });
const camLimited = (at: number): NetSample => ({ ...good(at), camBandwidthLimited: true });

/** Feed samples every 2 s from `from` to `to`. */
function run(st: NetState, from: number, to: number, mk: (at: number) => NetSample): NetState {
  for (let t = from; t <= to; t += 2000) st = stepNet(st, mk(t));
  return st;
}
const warm = () => run(initialNetState(), 0, NET_WARMUP_MS, good);
const T0 = NET_WARMUP_MS + 2000;

test('ignored while warming up after a connect', () => {
  const st = run(initialNetState(), 0, NET_WARMUP_MS - 2000, badUp);
  assert.deepEqual([st.up, st.down], [0, 0]);
});

test('upload trouble lowers then pauses the teacher camera, and never pauses student videos', () => {
  let st = run(warm(), T0, T0 + NET_STEP_DOWN_MS, badUp);
  assert.deepEqual([st.up, st.down], [1, 0], 'camera low first');
  st = run(st, T0 + NET_STEP_DOWN_MS + 2000, T0 + 2 * NET_STEP_DOWN_MS, badUp);
  assert.deepEqual([st.up, st.down], [2, 0], 'never skips a step');
  st = run(st, T0 + 2 * NET_STEP_DOWN_MS + 2000, T0 + 10 * NET_STEP_DOWN_MS, badUp);
  assert.deepEqual([st.up, st.down], [2, 0]);
  assert.deepEqual(netActions(st), { studentVideosOff: false, cameraLowOnly: true, cameraPaused: true });
});

test('download trouble pauses student videos and leaves the camera alone', () => {
  const st = run(warm(), T0, T0 + 5 * NET_STEP_DOWN_MS, badDown);
  assert.deepEqual([st.up, st.down], [0, 1]);
});

test('a short trouble spell (under 10 s) changes nothing', () => {
  let st = run(warm(), T0, T0 + NET_STEP_DOWN_MS - 4000, badUp);
  st = run(st, T0 + NET_STEP_DOWN_MS - 2000, T0 + 60_000, good);
  assert.deepEqual([st.up, st.down], [0, 0]);
});

test('camera "bandwidth limited" counts only after 15 s without a break', () => {
  // Blips of 12 s limited / 4 s fine, for 3 minutes: never a step.
  let st = warm();
  let t = T0;
  for (let i = 0; i < 12; i++) {
    st = run(st, t, t + 12_000, camLimited);
    st = run(st, t + 14_000, t + 16_000, good);
    t += 18_000;
  }
  assert.deepEqual([st.up, st.down], [0, 0]);
  // Limited without a break: counts after 15 s, steps after 10 s more.
  st = run(st, t, t + NET_CAM_BW_MS + NET_STEP_DOWN_MS - 2000, camLimited);
  assert.equal(st.up, 0);
  st = run(st, t + NET_CAM_BW_MS + NET_STEP_DOWN_MS, t + NET_CAM_BW_MS + NET_STEP_DOWN_MS + 2000, camLimited);
  assert.equal(st.up, 1);
});

test('LiveKit\'s own rating is not an input any more', () => {
  const g = src('components/classroom/TeacherNetGuard.tsx');
  assert.doesNotMatch(g, /connectionQuality/);
  assert.doesNotMatch(src('lib/netDegrade.ts'), /lkQuality|lk-poor/);
  assert.deepEqual(badReasons(good(0), 0), { up: [], down: [] });
});

test('steps up after a good stretch; a relapse doubles the wait', () => {
  let st: NetState = { ...initialNetState({ up: 2, down: 0 }), connectedAt: 0 };
  const t0 = NET_WARMUP_MS;
  st = run(st, t0, t0 + NET_STEP_UP_MS, good);
  assert.equal(st.up, 1);
  const upAt = st.upTrack.lastUpAt!;
  st = run(st, upAt + 2000, upAt + 2000 + NET_STEP_DOWN_MS, badUp);
  assert.equal(st.up, 2);
  assert.equal(st.upTrack.waitMs, Math.min(NET_STEP_UP_MAX_MS, NET_STEP_UP_MS * 2));
});

test('a drop of our own keeps the levels and restarts the clocks', () => {
  const st = stepNet(
    { ...initialNetState({ up: 1, down: 1 }), connectedAt: 0, camBwSince: 3 },
    { ...badUp(60_000), connected: false }
  );
  assert.deepEqual([st.up, st.down], [1, 1]);
  assert.equal(st.connectedAt, null);
  assert.equal(st.upTrack.badSince, null);
  assert.equal(st.camBwSince, null);
});

test('settling after an upload step up: only loss and RTT count', () => {
  const lim: NetSample = { ...camLimited(0) };
  assert.deepEqual(badReasons(lim, 60_000, true).up, []);
  assert.equal(badReasons({ ...lim, upLoss: 0.2 }, 60_000, true).up.length, 1, 'real loss still counts');
  assert.ok(NET_SETTLE_MS >= 25_000, 'the browser estimate took ~25 s to recover in the test');
});

test('one level number for logs; notices say what happened; voice, board and share kept', () => {
  assert.equal(netLevelOf({ up: 0, down: 0 }), 0);
  assert.equal(netLevelOf({ up: 1, down: 0 }), 1);
  assert.equal(netLevelOf({ up: 0, down: 1 }), 1);
  assert.equal(netLevelOf({ up: 1, down: 1 }), 2);
  assert.equal(netLevelOf({ up: 2, down: 0 }), 3);
  assert.equal(netNotice({ up: 0, down: 0 }), null);
  assert.match(netNotice({ up: 1, down: 0 })!, /camera is sent at low quality/);
  assert.doesNotMatch(netNotice({ up: 1, down: 0 })!, /Student|student/);
  assert.match(netNotice({ up: 0, down: 1 })!, /student videos are paused/);
  assert.match(netNotice({ up: 2, down: 1 })!, /very slow: your camera is paused and student videos are paused/);
  for (const l of [{ up: 1, down: 0 }, { up: 2, down: 1 }, { up: 0, down: 1 }] as const)
    assert.match(netNotice(l)!, /Voice, board and screen share continue/);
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
