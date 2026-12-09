import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  STUCK_RECONNECT_MS,
  TEACHER_STUCK_RECONNECT_MS,
  TEACHER_REJOIN_MAX_DELAY_MS,
  stuckReconnectMs,
  teacherRejoinDelayMs,
  jwtExpiry,
  tokenReusableForRejoin,
  livekitProbeUrl,
} from '../src/lib/rejoinPolicy';
import { isCancelledConnect } from '../src/lib/joinPacingLogic';
import { CAMERA_PARK_MS, parkCamera, takeParkedCamera } from '../src/lib/cameraPark';
import {
  HOLD_FRAME_MAX_MS,
  HOLD_RELEASE_AFTER_MS,
  teacherLinkTrouble,
  canReleaseHold,
  showHoldFrame,
  holdBannerText,
} from '../src/lib/teacherHoldLogic';
import { PULSE_TOPIC, PULSE_STALL_MS, pulsePayload, pulseStalled } from '../src/lib/teacherPulse';

const src = (p: string) => readFileSync(join(__dirname, '..', 'src', p), 'utf8');

// Dec 9, Part G2/G3: teacher continuity through a brief connection drop.
// Measured locally with a real cut of the teacher's traffic (iptables on the
// teacher browser's user): 8 s, 25 s, 30 s and 60 s cuts.

// ---- G2: faster recovery ----

test('teacher: stuck reconnect torn down sooner; students unchanged', () => {
  assert.equal(stuckReconnectMs(true), TEACHER_STUCK_RECONNECT_MS);
  assert.equal(stuckReconnectMs(false), STUCK_RECONNECT_MS);
  assert.ok(TEACHER_STUCK_RECONNECT_MS < STUCK_RECONNECT_MS);
});

test('teacher rejoin: first try at once, later ones capped short', () => {
  assert.ok(teacherRejoinDelayMs(0, () => 0) >= 100 && teacherRejoinDelayMs(0, () => 1) <= 300);
  for (let a = 1; a < 20; a++) {
    assert.ok(teacherRejoinDelayMs(a, () => 1) <= TEACHER_REJOIN_MAX_DELAY_MS * 1.25);
  }
  // Probing cadence: attempt 1 is about a second.
  assert.ok(teacherRejoinDelayMs(1, () => 0.5) <= 1_000);
});

const jwt = (payload: object) =>
  ['e30', Buffer.from(JSON.stringify(payload)).toString('base64url'), 'sig'].join('.');

test('token reuse: only while the held token has time left', () => {
  const now = 1_800_000_000_000;
  assert.equal(jwtExpiry(jwt({ exp: 1_800_000_600 })), 1_800_000_600);
  assert.equal(jwtExpiry('garbage'), null);
  assert.equal(jwtExpiry(jwt({ sub: 'x' })), null);
  assert.equal(tokenReusableForRejoin(jwt({ exp: now / 1000 + 600 }), now), true);
  assert.equal(tokenReusableForRejoin(jwt({ exp: now / 1000 + 60 }), now), false, 'under 2 minutes left: fetch a new one');
  assert.equal(tokenReusableForRejoin(undefined, now), false);
});

test('LiveKit probe URL is the server root over http(s)', () => {
  assert.equal(livekitProbeUrl('wss://lk.example.org'), 'https://lk.example.org/');
  assert.equal(livekitProbeUrl('ws://localhost:7880/rtc'), 'http://localhost:7880/');
  assert.equal(livekitProbeUrl('not a url'), null);
});

test('our own aborted connect is not a failed connect', () => {
  assert.equal(isCancelledConnect({ name: 'ConnectionError', reasonName: 'Cancelled', message: 'Client initiated disconnect' }), true);
  assert.equal(isCancelledConnect({ name: 'ConnectionError', message: 'Client initiated disconnect' }), true);
  assert.equal(isCancelledConnect({ name: 'ConnectionError', reasonName: 'ServerUnreachable', message: 'room connection has timed out (signal)' }), false);
  assert.equal(isCancelledConnect(null), false);
});

type FakeTrack = { readyState: string; stopped: boolean; stop(): void };
const fakeStream = () => {
  const t: FakeTrack = { readyState: 'live', stopped: false, stop() { this.stopped = true; this.readyState = 'ended'; } };
  return { t, s: { getTracks: () => [t], getVideoTracks: () => [t] } as unknown as MediaStream };
};

test('camera park: same choice takes it back; other choice or timeout stops it', async () => {
  const a = fakeStream();
  parkCamera(a.s, 'front');
  assert.equal(takeParkedCamera('front'), a.s);
  assert.equal(a.t.stopped, false);
  assert.equal(takeParkedCamera('front'), null, 'taken once only');

  const b = fakeStream();
  parkCamera(b.s, 'front');
  assert.equal(takeParkedCamera('back'), null);
  assert.equal(b.t.stopped, true, 'wrong camera: released, light off');

  const c = fakeStream();
  parkCamera(c.s, 'front', 20);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(c.t.stopped, true, 'not taken in time: stopped');
  assert.equal(takeParkedCamera('front'), null);
  assert.ok(CAMERA_PARK_MS <= 10_000);
});

test('ClassroomRoom wiring: stable LiveKit handlers, token reuse after a probe', () => {
  const s = src('components/classroom/ClassroomRoom.tsx');
  // An inline onError re-ran LiveKitRoom's connect effect on every render.
  assert.match(s, /onError=\{onRoomError\}/);
  assert.match(s, /onConnected=\{onRoomConnected\}/);
  assert.match(s, /const onRoomError = useCallback\(/);
  assert.doesNotMatch(s, /onError=\{\(e\)/);
  assert.match(s, /if \(isCancelledConnect\(e\)\) return;/);
  // Teacher rejoin: wait for LiveKit, then reconnect with the held token.
  const i = s.indexOf('tokenReusableForRejoin(held.token');
  assert.ok(i > 0);
  const after = s.slice(i, i + 900);
  assert.match(after, /livekitAnswers\(held\.url\)/);
  assert.match(after, /setConnKey/);
  assert.match(after, /checkTeacherToken\(\)/);
  // Token requests in a rejoin time out (AbortController, not AbortSignal.timeout: old iPads).
  assert.match(s, /REJOIN_TOKEN_TIMEOUT_MS\)/);
  assert.doesNotMatch(s, /AbortSignal\.timeout\(/);
  assert.match(s, /<ReconnectWatchdog stuckMs=\{stuckReconnectMs\(isTeacher\)\}/);
});

test('SelectivePublisher parks the camera across a rejoin', () => {
  const s = src('components/classroom/SelectivePublisher.tsx');
  assert.match(s, /takeParkedCamera\(/);
  assert.match(s, /parkCamera\(/);
});

// ---- G3: students keep a frozen picture with a banner ----

const base = { connected: true, teacherPresent: true, teacherWasPresent: true, teacherQualityLost: false, teacherLeftOnPurpose: false };

test('hold starts on a weak or dropped teacher, never on a deliberate leave', () => {
  assert.equal(teacherLinkTrouble(base), false);
  assert.equal(teacherLinkTrouble({ ...base, teacherQualityLost: true }), true);
  assert.equal(teacherLinkTrouble({ ...base, teacherPresent: false }), true, 'dropped out of the room');
  assert.equal(teacherLinkTrouble({ ...base, teacherPresent: false, teacherLeftOnPurpose: true }), false);
  assert.equal(teacherLinkTrouble({ ...base, teacherPresent: false, teacherWasPresent: false }), false, 'teacher not here yet');
  assert.equal(teacherLinkTrouble({ ...base, connected: false, teacherQualityLost: true }), false, 'own drop has its own notice');
});

test('hold release: when the video plays, or a few seconds after the teacher is back', () => {
  assert.equal(canReleaseHold({ trouble: true, teacherVideoPlaying: true, okForMs: 99_999 }), false);
  assert.equal(canReleaseHold({ trouble: false, teacherVideoPlaying: true, okForMs: 0 }), true);
  assert.equal(canReleaseHold({ trouble: false, teacherVideoPlaying: false, okForMs: HOLD_RELEASE_AFTER_MS - 1 }), false);
  assert.equal(canReleaseHold({ trouble: false, teacherVideoPlaying: false, okForMs: HOLD_RELEASE_AFTER_MS }), true);
});

test('frozen frame for a while, then the banner alone with calmer text', () => {
  assert.equal(showHoldFrame({ hasFrame: true, frameWanted: true, holdForMs: 1000 }), true);
  assert.equal(showHoldFrame({ hasFrame: true, frameWanted: false, holdForMs: 1000 }), false);
  assert.equal(showHoldFrame({ hasFrame: false, frameWanted: true, holdForMs: 1000 }), false);
  assert.equal(showHoldFrame({ hasFrame: true, frameWanted: true, holdForMs: HOLD_FRAME_MAX_MS + 1 }), false);
  assert.match(holdBannerText(1000), /Reconnecting/);
  assert.match(holdBannerText(HOLD_FRAME_MAX_MS + 1), /continues as soon as they are back/);
});

test('teacher pulse: tiny packet, stall only after one was heard', () => {
  assert.equal(PULSE_TOPIC, 't-pulse');
  assert.equal(new TextDecoder().decode(pulsePayload()), '{"v":1}');
  assert.equal(pulseStalled({ seen: false, lastAt: 0, now: 1e9 }), false, 'native apps send none: no false hold');
  assert.equal(pulseStalled({ seen: true, lastAt: 0, now: PULSE_STALL_MS - 1 }), false);
  assert.equal(pulseStalled({ seen: true, lastAt: 0, now: PULSE_STALL_MS }), true);
});

test('TeacherHold wiring: students only, pulse from teachers only', () => {
  const room = src('components/classroom/ClassroomRoom.tsx');
  assert.match(room, /\{isTeacher && <TeacherPulse \/>\}/);
  assert.match(room, /<TeacherHold teacherIdentities=\{teacherIdentities\}/);
  const hold = src('components/classroom/TeacherHold.tsx');
  assert.match(hold, /data-testid="teacher-hold"/);
  assert.match(hold, /data-testid="teacher-hold-frame"/);
  assert.match(hold, /senderKind\(p\?\.identity\) !== 'teacher'/);
  assert.match(hold, /DisconnectReason\.CLIENT_INITIATED/);
  assert.match(hold, /reliable: false/);
  // No debug logging left behind.
  assert.doesNotMatch(hold, /TMPHOLD/);
});
