import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TrackSource } from 'livekit-server-sdk';
import { chatAudience, type AudiencePerson } from '../src/lib/chatAudience';
import { classroomGrant, livekitRoomName, publishPermission, publishSourcesFor } from '../src/lib/livekit';

const people: AudiencePerson[] = [
  { id: 't1', role: 'TEACHER', livekitIdentity: 'teacher_x' },
  { id: 's1', role: 'STUDENT', livekitIdentity: 'student_1' },
  { id: 's2', role: 'STUDENT', livekitIdentity: 'student_2' },
  { id: 's3', role: 'STUDENT', livekitIdentity: 'student_3' },
];

test('broadcast chat reaches everyone admitted', () => {
  const a = chatAudience({ scope: 'BROADCAST', senderParticipantId: 't1', recipientParticipantId: null }, people);
  assert.deepEqual(a.sort(), ['student_1', 'student_2', 'student_3', 'teacher_x']);
});

test('teacher DM reaches only the teacher and that student', () => {
  const a = chatAudience({ scope: 'DIRECT', senderParticipantId: 't1', recipientParticipantId: 's2' }, people);
  assert.deepEqual(a.sort(), ['student_2', 'teacher_x']);
});

test('student → teacher message reaches only the teacher and the sender', () => {
  const a = chatAudience({ scope: 'TEACHER', senderParticipantId: 's3', recipientParticipantId: null }, people);
  assert.deepEqual(a.sort(), ['student_3', 'teacher_x']);
});

test('student grant: no data publishing (server relays strokes/chat/hand), no screen share', () => {
  const g = classroomGrant({ role: 'STUDENT', roomName: 'r', allowCamera: true, mutedByTeacher: false });
  assert.equal(g.canPublishData, false);
  assert.equal(g.canPublish, true);
  assert.deepEqual(g.canPublishSources, [TrackSource.CAMERA, TrackSource.MICROPHONE]);
});

test('student grant (Dec 9, Part G): camera always granted (server mute enforces pages), mic by the grant', () => {
  // Taking CAMERA out of the grant made livekit-client unpublish/republish the
  // camera on every page turn (2 MiB resume failures). Pages are enforced by a
  // server mute instead (tracksToMute). Mic privacy stays in the grant.
  const g = classroomGrant({ role: 'STUDENT', roomName: 'r', allowCamera: false, mutedByTeacher: true });
  assert.equal(g.canPublish, true);
  assert.deepEqual(g.canPublishSources, [TrackSource.CAMERA]);
  const locked = classroomGrant({ role: 'STUDENT', roomName: 'r', allowCamera: false, mutedByTeacher: false, micLocked: true });
  assert.deepEqual(locked.canPublishSources, [TrackSource.CAMERA]);
});

test('publishPermission never returns canPublish with an empty source list', () => {
  assert.deepEqual(publishPermission([]), { canPublish: false, canPublishSources: [] });
  assert.deepEqual(publishPermission([TrackSource.MICROPHONE]), { canPublish: true, canPublishSources: [TrackSource.MICROPHONE] });
});

test('teacher grant: all sources, data publishing for the whiteboard', () => {
  const g = classroomGrant({ role: 'TEACHER', roomName: 'r' });
  assert.equal(g.canPublishData, true);
  assert.deepEqual(g.canPublishSources, [
    TrackSource.CAMERA,
    TrackSource.MICROPHONE,
    TrackSource.SCREEN_SHARE,
    TrackSource.SCREEN_SHARE_AUDIO,
  ]);
});

test('publishSourcesFor never adds screen share unless asked', () => {
  assert.deepEqual(publishSourcesFor({ allowCamera: true, allowMic: true }), [
    TrackSource.CAMERA,
    TrackSource.MICROPHONE,
  ]);
});

test('LiveKit room name changes with the session id', () => {
  assert.notEqual(livekitRoomName('ABC123', 's1'), livekitRoomName('ABC123', 's2'));
  assert.equal(livekitRoomName('ABC123', 's1'), 'classroom_ABC123_s1');
});
