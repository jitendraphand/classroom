import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  decodeStaffTalk,
  isStaffVoiceIdentity,
  parseTalkMode,
  staffVoiceIdentity,
  talkIdle,
  talkInUseMessage,
  teacherPrivatePermissions,
  teacherTalkView,
  TALK_IDLE_MS,
  type StaffTalk,
} from '../src/lib/staffTalkLogic';
import { allPrivileges, hasPrivilege, parsePrivilegeBody, PRIVILEGES } from '../src/lib/privileges';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const talk: StaffTalk = {
  adminId: 'a1',
  adminName: 'Asha',
  mode: 'private',
  voiceIdentity: staffVoiceIdentity('a1', 'x9'),
  observerIdentity: 'observer_a1_abc',
  startedAt: 1000,
  lastVoiceAt: 1000,
};

test('#115: voice identity, modes and the in-use message', () => {
  assert.equal(talk.voiceIdentity, 'staffvoice_a1_x9');
  assert.ok(isStaffVoiceIdentity(talk.voiceIdentity));
  assert.ok(!isStaffVoiceIdentity('student_1'));
  assert.ok(!isStaffVoiceIdentity(null));
  assert.equal(parseTalkMode('class'), 'class');
  assert.equal(parseTalkMode('private'), 'private');
  assert.equal(parseTalkMode('all'), null);
  assert.equal(talkInUseMessage(talk), 'In use by Asha (talking privately with the teacher).');
  assert.equal(talkInUseMessage({ ...talk, mode: 'class' }), 'In use by Asha (speaking to the class).');
});

test('#115: ends after 10 minutes without speech', () => {
  assert.ok(!talkIdle(talk, 1000 + TALK_IDLE_MS - 1));
  assert.ok(talkIdle(talk, 1000 + TALK_IDLE_MS));
  assert.equal(TALK_IDLE_MS, 600_000);
});

test('#115: stored talk decodes safely; the teacher view has no admin id', () => {
  assert.deepEqual(decodeStaffTalk(JSON.stringify(talk)), talk);
  assert.equal(decodeStaffTalk('not json'), null);
  assert.equal(decodeStaffTalk(JSON.stringify({ ...talk, mode: 'loud' })), null);
  assert.equal(decodeStaffTalk(null), null);
  const legacy = decodeStaffTalk(JSON.stringify({ ...talk, lastVoiceAt: undefined, adminName: '' }));
  assert.equal(legacy?.lastVoiceAt, 1000);
  assert.equal(legacy?.adminName, 'School admin');
  const v = teacherTalkView(talk);
  assert.deepEqual(v, { mode: 'private', adminName: 'Asha', voiceIdentity: talk.voiceIdentity, observerIdentity: talk.observerIdentity, since: 1000 });
  assert.ok(!('adminId' in (v as object)));
  assert.equal(teacherTalkView(null), null);
});

test('#115: private talk — teacher mic goes only to the talking admin', () => {
  const perms = teacherPrivatePermissions({
    talk,
    others: ['student_b', 'student_a', 'observer_a2_zzz', talk.observerIdentity, talk.voiceIdentity, 'student_a'],
    micSid: 'TR_mic',
    allSids: ['TR_cam', 'TR_mic', 'TR_screen'],
  });
  const byId = Object.fromEntries(perms.map((p) => [p.participantIdentity, p]));
  assert.equal(perms.length, 5);
  assert.equal(byId[talk.voiceIdentity].allowAll, true);
  assert.equal(byId[talk.observerIdentity].allowAll, true);
  for (const id of ['student_a', 'student_b', 'observer_a2_zzz']) {
    assert.equal(byId[id].allowAll, false);
    assert.deepEqual(byId[id].allowedTrackSids, ['TR_cam', 'TR_screen']);
  }
});

test('#115: "Speak in class" privilege', () => {
  assert.ok(PRIVILEGES.includes('speakInClass'));
  assert.equal(allPrivileges(true).speakInClass, true);
  // Older forms without the key leave it unchanged.
  const parsed = parsePrivilegeBody({ privSchedule: true }) as Record<string, unknown> | null;
  assert.ok(!parsed || !('privSpeakInClass' in parsed) || parsed.privSpeakInClass === undefined);
  assert.equal(typeof hasPrivilege, 'function');
});

test('#115: route guards and wiring', () => {
  const route = read('src/app/api/admin/live/[code]/talk/route.ts');
  assert.match(route, /requireAdminApi\('monitorLive'\)/);
  assert.match(route, /hasPrivilege\(admin\.privileges, admin\.kind, 'speakInClass'\)/);
  assert.match(route, /isObserverIdentityForAdmin\(observerIdentity, admin\.id\)/);
  const srv = read('src/lib/staffTalk.ts');
  assert.match(srv, /NX/);
  assert.match(srv, /staff_talk_start/);
  assert.match(srv, /staff_talk_end/);
  const state = read('src/app/api/rooms/[code]/state/route.ts');
  assert.match(state, /teacherMicPrivate/);
  const ctl = read('src/components/admin/StaffTalkControls.tsx');
  // Permissions before the mic, so a private voice never reaches students.
  assert.ok(ctl.indexOf("applyVoicePermissions(room, mode);\n      await room.localParticipant.setMicrophoneEnabled(true)") > 0);
  const teacher = read('src/components/classroom/StaffTalkTeacher.tsx');
  assert.match(teacher, /setTrackSubscriptionPermissions\(false/);
  assert.match(teacher, /PRIVATE_UNMUTE_DELAY_MS/);
  const page = read('src/app/admin/live/[code]/page.tsx');
  assert.match(page, /ownVoice && p\.identity === ownVoice/);
  const room = read('src/components/classroom/ClassroomRoom.tsx');
  assert.match(room, /StudentTeacherMicPrivacy on=\{!!state\?\.teacherMicPrivate\}/);
});
