import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TrackSource, TrackType } from 'livekit-server-sdk';
import { effectiveStudentSources, tracksToMute, studentGrantSources } from '../src/lib/livekit';
import { RESUME_MLINE_LIMIT, sessionMLines, tooBigToResume } from '../src/lib/resumeGuard';

const src = (p: string) => readFileSync(join(__dirname, '..', 'src', p), 'utf8');

// Dec 8 logs: teacher resumes failed at LiveKit's 2 MiB signal limit because
// every republished student track added m-lines (Part G).

test('page turn: the grant keeps CAMERA, a server mute holds the camera instead', () => {
  const ctx = { teacherPresent: true, spotlightIdentities: new Set<string>() };
  const off = effectiveStudentSources({ identity: 'student_a', allowCamera: false, allowMic: false }, ctx);
  assert.deepEqual(off.sources, [TrackSource.CAMERA]);
  const cam = [{ sid: 'TR_cam', type: TrackType.VIDEO, source: TrackSource.CAMERA }];
  assert.deepEqual(tracksToMute(cam, off), ['TR_cam']);
  const on = effectiveStudentSources({ identity: 'student_a', allowCamera: true, allowMic: false }, ctx);
  assert.deepEqual(on.sources, off.sources, 'grant unchanged across a page turn: no unpublish');
  assert.deepEqual(tracksToMute(cam, on), []);
});

test('mic privacy stays in the grant', () => {
  assert.deepEqual(studentGrantSources(false), [TrackSource.CAMERA]);
  assert.deepEqual(studentGrantSources(true), [TrackSource.CAMERA, TrackSource.MICROPHONE]);
  const away = effectiveStudentSources({ identity: 'student_a', allowCamera: true, allowMic: true }, { teacherPresent: false, spotlightIdentities: new Set() });
  assert.equal(away.allowMic, false);
});

test('resume guard: only a big session skips the resume and rejoins', () => {
  const t = (n: number) => ({ getTransceivers: () => new Array(n) });
  assert.equal(sessionMLines({ pcManager: { publisher: t(3), subscriber: t(40) } }), 43);
  assert.equal(tooBigToResume(43), false);
  assert.equal(tooBigToResume(sessionMLines({ pcManager: { publisher: t(3), subscriber: t(RESUME_MLINE_LIMIT) } })), true);
  assert.equal(sessionMLines(null), 0);
  assert.equal(sessionMLines({ pcManager: { subscriber: { getTransceivers: () => { throw new Error('closed'); } } } }), 0);
  assert.equal(tooBigToResume(NaN), false);
  // Dec 8: 341 m-lines = 2.18 MB (~6.4 KB each). 200 ≈ 1.3 MB: room to spare.
  assert.ok(RESUME_MLINE_LIMIT * 6400 < 2 * 1024 * 1024 * 0.65);
  const room = src('components/classroom/ClassroomRoom.tsx');
  assert.match(room, /<ResumeGuard onBigDrop=\{\(\) => void rejoin\(\)\} \/>/);
  assert.match(room, /room\.on\(RoomEvent\.Reconnecting, onDrop\)/);
  assert.doesNotMatch(room, /fullReconnectOnNext/);
});

test('camera publication is kept: paused / swapped in place, unpublished only when turned off', () => {
  const s = src('components/classroom/SelectivePublisher.tsx');
  assert.match(s, /current\.replaceTrack\(wrap\(live\), true\)/);
  assert.match(s, /Camera standby \(device closed\): keep the publication, muted/);
  assert.doesNotMatch(s, /const source = camDesired && canPublishVideo \? previewTrack : null/);
  assert.match(s, /if \(!camDesired\) \{\s*if \(current\) \{[\s\S]*?unpublishThenStop/);
});

test('phone self-mute keeps the mic publication with the device released', () => {
  const s = src('components/classroom/SelectivePublisher.tsx');
  assert.match(s, /await releaseMutedMic\(warm\)/);
  const lp = src('components/classroom/localPublish.ts');
  assert.match(lp, /track\.stopOnMute = true/);
});

test('rejoin restores the person\'s own mic/camera choice; a student mic always comes back off', async () => {
  const { initialMedia, rememberMediaChoice, recallMediaChoice, forgetMediaChoice } = await import('../src/lib/mediaChoice');
  assert.deepEqual(initialMedia(true, null), { mic: true, cam: false }, 'teacher defaults unchanged');
  assert.deepEqual(initialMedia(true, { mic: false, cam: true }), { mic: false, cam: true }, 'muted teacher stays muted, camera stays on');
  assert.deepEqual(initialMedia(false, { mic: true, cam: false }), { mic: false, cam: false }, 'student mic never restored on');
  assert.deepEqual(initialMedia(false, null), { mic: false, cam: true });
  rememberMediaChoice('ABC123', { mic: false, cam: true });
  assert.deepEqual(recallMediaChoice('ABC123'), { mic: false, cam: true });
  forgetMediaChoice('ABC123');
  assert.equal(recallMediaChoice('ABC123'), null);
  const room = src('components/classroom/ClassroomRoom.tsx');
  assert.match(room, /useState\(\(\) => initialMedia\(isTeacher, recallMediaChoice\(code\)\)\)/);
  assert.match(room, /markEnded = useCallback\(\(classSessionId[^)]*\) => \{\s*forgetMediaChoice\(code\);/);
});
