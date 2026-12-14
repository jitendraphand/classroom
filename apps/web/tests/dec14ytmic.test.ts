import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { effectiveMicRule, micHeldForVideo, studentMayUnmute } from '../src/lib/micRules';
import { effectiveStudentSources } from '../src/lib/livekit';

const src = (p: string) => readFileSync(join(__dirname, '../src', p), 'utf8');

test('yt mic hold: own unmute rules pause while a video shows; the teacher\'s permission still works', () => {
  assert.equal(effectiveMicRule('anytime', true), 'teacher');
  assert.equal(effectiveMicRule('camera', true), 'teacher');
  assert.equal(effectiveMicRule('anytime', false), 'anytime');
  const rule = effectiveMicRule('anytime', true);
  assert.equal(studentMayUnmute({ rule, teacherAllowed: false, camOn: true }), false);
  assert.equal(studentMayUnmute({ rule, teacherAllowed: true, camOn: false }), true);
  assert.equal(micHeldForVideo({ rule: 'anytime', videoShowing: true, teacherAllowed: false, camOn: false }), true);
  assert.equal(micHeldForVideo({ rule: 'camera', videoShowing: true, teacherAllowed: false, camOn: false }), false, 'the camera note explains it');
  assert.equal(micHeldForVideo({ rule: 'teacher', videoShowing: true, teacherAllowed: false, camOn: true }), false);
  assert.equal(micHeldForVideo({ rule: 'anytime', videoShowing: true, teacherAllowed: true, camOn: true }), false);
});

test('yt mic hold: the LiveKit grant follows the effective rule', () => {
  const ctx = { teacherPresent: true, spotlightIdentities: new Set<string>(), observerActive: false, staffMeeting: false, camOn: undefined };
  const req = { identity: 'student_a', allowMic: false, allowCamera: false };
  assert.equal(effectiveStudentSources(req, { ...ctx, micRule: effectiveMicRule('anytime', false) }).allowMic, true);
  assert.equal(effectiveStudentSources(req, { ...ctx, micRule: effectiveMicRule('anytime', true) }).allowMic, false);
  assert.equal(effectiveStudentSources({ ...req, allowMic: true }, { ...ctx, micRule: effectiveMicRule('anytime', true) }).allowMic, true);
});

test('yt mic hold: wired into the grant, the token, /state and the YouTube route', () => {
  assert.match(src('lib/livekit.ts'), /getEffectiveMicRule\(code, room\.sessionId\)/);
  assert.match(src('app/api/rooms/[code]/token/route.ts'), /getEffectiveMicRule\(code, room\.sessionId\)/);
  const state = src('app/api/rooms/[code]/state/route.ts');
  assert.match(state, /rule: effectiveMicRule\(micRule, !!youtube\)/);
  assert.match(state, /micHeldForVideo:/);
  const yt = src('app/api/rooms/[code]/youtube/route.ts');
  assert.match(yt, /if \(!prev\) await micsFollowVideo\(true\)/);
  assert.match(yt, /if \(had\) await micsFollowVideo\(false\)/);
  assert.match(src('components/classroom/ClassroomRoom.tsx'), /VIDEO_HEADPHONES_NOTE/);
});
