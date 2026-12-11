import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_MIC_RULE, decodeMicRule, encodeMicRule, ruleAllowsMic, studentMayUnmute } from '../src/lib/micRules';
import { rosterMicState } from '../src/lib/speakingRules';
import { classroomGrant, effectiveStudentSources } from '../src/lib/livekit';

const src = (p: string) => readFileSync(`src/${p}`, 'utf8');

test('three rules; only the teacher unmutes by default', () => {
  assert.equal(DEFAULT_MIC_RULE, 'teacher');
  assert.equal(ruleAllowsMic('teacher', true), false);
  assert.equal(ruleAllowsMic('camera', true), true);
  assert.equal(ruleAllowsMic('camera', false), false);
  assert.equal(ruleAllowsMic('anytime', false), true);
  // The teacher's own permission works under every rule.
  assert.equal(studentMayUnmute({ rule: 'teacher', teacherAllowed: true, camOn: false }), true);
  assert.equal(studentMayUnmute({ rule: 'teacher', teacherAllowed: false, camOn: true }), false);
});

test('the rule is stored per class session: a new class is back on the default', () => {
  const v = encodeMicRule('s1', 'anytime');
  assert.equal(decodeMicRule(v, 's1'), 'anytime');
  assert.equal(decodeMicRule(v, 's2'), 'teacher');
  assert.equal(decodeMicRule('s1|junk', 's1'), 'teacher');
  assert.equal(decodeMicRule(null, 's1'), 'teacher');
});

test('LiveKit: the rule grants the microphone, but not camera publishing', () => {
  const base = { teacherPresent: true, spotlightIdentities: new Set<string>(), observerActive: false };
  const req = { identity: 'student_a', allowMic: false, allowCamera: false };
  assert.equal(effectiveStudentSources(req, { ...base, micRule: 'teacher' }).allowMic, false);
  const any = effectiveStudentSources(req, { ...base, micRule: 'anytime' });
  assert.equal(any.allowMic, true);
  assert.equal(any.allowCamera, false); // a self-unmute rule does not let every student publish video
  const cam = new Map([['student_a', true]]);
  assert.equal(effectiveStudentSources(req, { ...base, micRule: 'camera', camOn: cam }).allowMic, true);
  assert.equal(effectiveStudentSources(req, { ...base, micRule: 'camera', camOn: new Map() }).allowMic, false);
  // Teacher away still locks every student mic.
  assert.equal(effectiveStudentSources(req, { ...base, teacherPresent: false, micRule: 'anytime' }).allowMic, false);
  const grant = classroomGrant({ role: 'STUDENT', roomName: 'r', mutedByTeacher: true, ruleMicAllowed: true });
  assert.ok((grant.canPublishSources as unknown as number[]).length >= 1);
});

test('roster mic follows the rule', () => {
  const self = rosterMicState({ name: 'A', mutedByTeacher: true, micLive: false, camOn: true, rule: 'camera' });
  assert.equal(self.state, 'allowed');
  // Dec 3: one click unlocks so the next click can ask the student to unmute.
  assert.equal(self.disabled, false);
  assert.equal(self.action, 'allow');
  assert.match(self.label, /can unmute themselves/);
  assert.equal(rosterMicState({ name: 'A', mutedByTeacher: true, micLive: false, camOn: false, rule: 'camera' }).state, 'locked');
  assert.equal(rosterMicState({ name: 'A', mutedByTeacher: true, micLive: true, rule: 'anytime' }).action, 'mute');
});

test('wiring: route, state, student lock, students join muted, Mute under self-unmute rules', () => {
  const route = src('app/api/rooms/[code]/mic-rule/route.ts');
  // Owner teacher, or a staff meeting's co-presenter (Dec 11 Part 5; lib/coPresenter checks the teacher session).
  assert.match(route, /roomController\(room\)/);
  assert.match(src('lib/coPresenter.ts'), /getTeacherSession\(\)/);
  assert.match(route, /z\.enum\(MIC_RULES\)/);
  assert.match(src('app/api/rooms/[code]/state/route.ts'), /micAllowed:/);
  assert.match(src('app/api/rooms/[code]/token/route.ts'), /ruleMicAllowed/);
  const room = src('components/classroom/ClassroomRoom.tsx');
  // Dec 9 (Part G): the start state comes from lib/mediaChoice; a student's
  // mic is always off on (re)join (unit-tested in dec9churn.test.ts).
  assert.match(room, /const \[micOn, setMicOn\] = useState\(startMedia\.mic\);/);
  assert.match(src('lib/mediaChoice.ts'), /return \{ mic: false, cam: recalled\?\.cam \?\? true \};/);
  assert.match(room, /state\.me\.micAllowed/);
  assert.match(room, /'Turn your camera on to unmute'/);
  assert.match(src('app/api/rooms/[code]/mute/route.ts'), /muteStudentMicTracks/);
  const roster = src('components/classroom/TeacherRoster.tsx');
  assert.match(roster, /data-testid="roster-mic-rules"/);
  assert.match(roster, /Students always join muted/);
});
