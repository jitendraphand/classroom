import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

// Dec 11 Part 1: the admin grants the right to start staff meetings.
test('staff meeting privilege: schema, admin API and Teachers tab toggle', () => {
  assert.match(read('prisma/schema.prisma'), /canStaffMeeting\s+Boolean\s+@default\(false\)/);
  const api = read('src/app/api/admin/teachers/[id]/route.ts');
  assert.match(api, /requireAdminApi\('manageTeachers'\)/);
  assert.match(api, /canStaffMeeting: z\.boolean\(\)\.optional\(\)/);
  assert.match(read('src/lib/teachers.ts'), /canStaffMeeting: t\.canStaffMeeting === true/);
  const page = read('src/app/admin/teachers/page.tsx');
  assert.match(page, /data-testid="teacher-staff-meeting-toggle"/);
  assert.match(page, /canStaffMeeting: !t\.canStaffMeeting/);
});

// Dec 11 Part 2: start / end a staff meeting from the teacher dashboard.
test('staff meeting: own room code, no class session, admin-granted teachers only', () => {
  assert.match(read('prisma/schema.prisma'), /staffMeeting\s+Boolean\s+@default\(false\)/);
  const lib = read('src/lib/staffMeeting.ts');
  assert.match(lib, /canStaffMeeting/);
  assert.match(lib, /allocateUniqueCode\(\)/, 'never the permanent class code');
  assert.doesNotMatch(lib, /classSession/, 'a meeting is never a class');
  assert.match(read('src/lib/staffJoinPaths.ts'), /staffJoinPath[\s\S]*'\/join-teacher'/);
  assert.match(lib, /staffJoinPath/);
  const api = read('src/app/api/teacher/staff-meeting/route.ts');
  assert.match(api, /getTeacherSession/);
  assert.match(api, /startStaffMeeting/);
  const card = read('src/components/teacher/StaffMeetingCard.tsx');
  assert.match(card, /if \(!allowed && !meeting\) return null/);
  assert.match(card, /\/api\/rooms\/\$\{meeting\.code\}\/end/);
  assert.match(read('src/app/teacher/dashboard/page.tsx'), /<StaffMeetingCard onOpen=\{go\} \/>/);
});

// Dec 11 Part 3: /join-teacher (name, campus, meeting code; no password by the owner's choice).
import { cleanMeetingCode, cleanStaffName, parseStaffJoin, staffDisplayName } from '../src/lib/staffJoin';

test('join-teacher input checks', () => {
  assert.equal(cleanStaffName('  Asha   Rao '), 'Asha Rao');
  assert.equal(cleanStaffName('<b>x</b>'), '');
  assert.equal(cleanStaffName('रवि कुमार'), 'रवि कुमार');
  assert.equal(cleanMeetingCode(' bx-yb35 '), 'BXYB35');
  assert.equal(cleanMeetingCode('no!'), '');
  assert.deepEqual(parseStaffJoin({ name: 'Asha', campus: 'airportcampus', code: 'bxyb35' }), {
    ok: true,
    value: { name: 'Asha', campus: 'AIRPORTCAMPUS', code: 'BXYB35' },
  });
  assert.equal(parseStaffJoin({ name: 'Asha', code: 'BXYB35' }).ok, false);
  assert.equal(staffDisplayName('Asha', 'City Campus'), 'Asha · City Campus');
});

test('join-teacher route: staff meetings only, joins muted, rate limited', () => {
  const r = read('src/app/api/join-teacher/route.ts');
  assert.match(r, /!room\.staffMeeting/);
  assert.match(r, /mutedByTeacher: true/);
  assert.match(r, /role: 'STUDENT'/);
  assert.match(r, /overRateLimit\(`join-teacher:/);
  const f = read('src/components/staff/StaffJoinForm.tsx');
  assert.match(f, /disabled=\{!ready \|\| !!busy\}/, 'no join before hydration');
  assert.match(read('src/app/join-teacher/[code]/page.tsx'), /redirect\('\/join-teacher'\)/, 'old code links open the list form');
});

// Dec 11 Part 4: meeting wording, and the admin Live tab lists staff meetings apart from classes.
test('meeting wording swaps class words for meeting words', async () => {
  const { meetingText } = await import('../src/lib/meetingWords');
  assert.equal(meetingText('Teacher is in the room'), 'Presenter is in the room');
  assert.equal(meetingText('1 student camera on'), '1 teacher camera on');
  assert.equal(meetingText('Leave class'), 'Leave meeting');
  assert.equal(meetingText('Student removed from the class.'), 'Teacher removed from the meeting.');
  assert.match(read('src/app/api/rooms/[code]/state/route.ts'), /staffMeeting: room\.staffMeeting/);
  assert.match(read('src/components/classroom/meetingMode.ts'), /useSyncExternalStore/);
});

test('admin staff meetings: monitorLive only, staff rooms only, on the Live tab', () => {
  const r = read('src/app/api/admin/staff-meetings/route.ts');
  assert.match(r, /requireAdminApi\('monitorLive'\)/);
  assert.match(r, /staffMeeting: true/);
  assert.match(r, /!room\.staffMeeting/);
  assert.match(r, /endedBy: 'admin'/);
  assert.match(read('src/app/admin/live/page.tsx'), /<StaffMeetingsLive \/>/);
});

// Dec 11 Part 5a: one co-presenter; presenter-like rights on the server.
test('co-presenter rules: who may choose, who may be removed', async () => {
  const { mayChooseCoPresenter, mayRemove } = await import('../src/lib/coPresenter');
  const presenter = { by: 'presenter' } as const;
  const co = { by: 'co', participantId: 'p1', identity: 'student_p1' } as const;
  assert.equal(mayChooseCoPresenter(presenter, null, 'p2').ok, true);
  assert.equal(mayChooseCoPresenter(presenter, 'p1', null).ok, true);
  assert.equal(mayChooseCoPresenter(co, 'p1', 'p2').ok, true, 'co-presenter passes the role on');
  assert.equal(mayChooseCoPresenter(co, 'p1', null).ok, true, 'co-presenter steps down');
  assert.equal(mayChooseCoPresenter(co, 'p9', 'p2').ok, false, 'a former co-presenter cannot');
  assert.equal(mayRemove(co, 'p2'), true);
  assert.equal(mayRemove(co, 'p1'), false);
  assert.equal(mayRemove(presenter, 'p1'), true);
});

test('co-presenter: one at a time, grants and routes', async () => {
  assert.match(read('prisma/schema.prisma'), /coPresenterId\s+String\?/);
  const lib = read('src/lib/coPresenter.ts');
  assert.match(lib, /updateMany\(\{\s*where: \{ id: room\.id, coPresenterId: prevId \}/, 'compare-and-set: strictly one');
  const lk = read('src/lib/livekit.ts');
  assert.match(lk, /req\.identity === ctx\.coPresenterIdentity/, 'permission pushes keep the role');
  assert.match(lk, /isTeacher \|\| input\.coPresenter/, 'token grant includes screen share');
  const { classroomGrant } = await import('../src/lib/livekit');
  const g = classroomGrant({ role: 'STUDENT', roomName: 'r', coPresenter: true, mutedByTeacher: true, micLocked: true });
  assert.equal(g.canPublishSources.length, 4);
  assert.equal(g.canPublishData, false);
  for (const r of ['mute', 'mic-rule', 'stage', 'unmute-ask', 'camera-ask', 'leave']) {
    assert.match(read(`src/app/api/rooms/[code]/${r}/route.ts`), /roomController/, r);
  }
  assert.match(read('src/app/api/rooms/[code]/mute/route.ts'), /co-presenter controls their own mic/);
  assert.doesNotMatch(read('src/app/api/rooms/[code]/end/route.ts'), /roomController/, 'only the presenter ends');
  const route = read('src/app/api/rooms/[code]/co-presenter/route.ts');
  assert.match(route, /!room\.staffMeeting/);
  assert.match(route, /Only the presenter can stop/);
});

// Dec 11 Part 5b: co-presenter screens.
test('co-presenter UI: shares are shown like the presenter, roster controls, one share at a time', async () => {
  const roles = read('src/components/classroom/participantRoles.ts');
  assert.match(roles, /export function isPresenterParticipant/);
  assert.match(roles, /coPresenter === true/);
  assert.match(read('src/components/classroom/StudentMediaPrivacy.tsx'), /isPresenterParticipant\(p, teacherSet\)/);
  assert.match(read('src/components/classroom/StudentMediaPrivacy.tsx'), /if \(openToAll\)[\s\S]*setTrackSubscriptionPermissions\(true\)/, 'others may receive the co-presenter share');
  const room = read('src/components/classroom/ClassroomRoom.tsx');
  assert.match(room, /showScreenShare: isTeacher \|\| isCo/);
  assert.match(room, /data-testid="co-share-bar"/);
  assert.match(room, /The presenter is sharing\. One share at a time/);
  assert.match(room, /is sharing\. Stop their share first \(one share at a time\)/);
  assert.match(room, /data-testid="co-step-down"/);
  assert.match(room, /micLockedNoTeacher = !isTeacher && !state\?\.me\?\.coPresenter/);
  const roster = read('src/components/classroom/TeacherRoster.tsx');
  assert.match(roster, /data-testid="roster-co-tag"|testId="roster-co-presenter"/);
  assert.match(roster, /Pass the co-presenter role to/);
  const { isCoPresenterParticipant } = await import('../src/components/classroom/participantRoles');
  assert.equal(isCoPresenterParticipant({ metadata: JSON.stringify({ coPresenter: true }) }), true);
  assert.equal(isCoPresenterParticipant({ metadata: '{"role":"STUDENT"}' }), false);
  assert.equal(isCoPresenterParticipant({ metadata: 'not json' }), false);
});

// Dec 11 Part 6: meeting quality, everyone sees everyone, presenter-first order.
test('staff meeting part 6: quality profiles (the low media profile still wins)', async () => {
  const vq = await import('../src/lib/videoQuality');
  vq.setMediaProfile('standard');
  vq.setStaffMeetingQuality(false);
  const classCam = vq.teacherCamera();
  vq.setStaffMeetingQuality(true);
  assert.equal(vq.staffMeetingQuality(), true);
  assert.equal(vq.teacherCamera().capture.height.ideal, 720);
  assert.notDeepEqual(vq.teacherCamera(), classCam);
  assert.ok(vq.screenShare().encoding.maxBitrate >= 6_000_000);
  assert.equal(vq.studentCamera().simulcast, true, 'joiner cameras are simulcast so a small tile takes the small layer');
  vq.setMediaProfile('low');
  assert.notEqual(vq.teacherCamera().capture.height.ideal, 720, 'the server low profile overrides meeting quality');
  vq.setMediaProfile('standard');
  vq.setStaffMeetingQuality(false);
});

test('staff meeting part 6: every joiner may publish a camera; token and state say so', async () => {
  const { effectiveStudentSources } = await import('../src/lib/livekit');
  const ctx = { teacherPresent: true, spotlightIdentities: new Set<string>(), observerActive: false, micRule: undefined, camOn: new Map() };
  const req = { identity: 'student_x', allowCamera: false, allowMic: false };
  assert.equal(effectiveStudentSources(req as never, ctx as never).allowCamera, false);
  assert.equal(effectiveStudentSources(req as never, { ...ctx, staffMeeting: true } as never).allowCamera, true);
  const token = read('src/app/api/rooms/[code]/token/route.ts');
  assert.match(token, /meetingCam = !isTeacher && room\.staffMeeting/);
  assert.match(token, /staffMeeting: room\.staffMeeting/);
  const state = read('src/app/api/rooms/[code]/state/route.ts');
  assert.match(state, /meetingCam = room\.staffMeeting && !!me && me\.role === 'STUDENT'/);
  assert.match(state, /isTeacher \|\| meIsCo \|\| room\.staffMeeting/);
});

test('staff meeting part 6: gallery order is presenter, co-presenter, speakers, self, then names', async () => {
  const { meetingGalleryOrder, galleryPageSize } = await import('../src/lib/meetingGallery');
  const people = [
    { identity: 's10', name: 'Teacher 10' },
    { identity: 's2', name: 'Teacher 2' },
    { identity: 'me', name: 'Zed' },
    { identity: 'co', name: 'Bina' },
    { identity: 'talk', name: 'Yash' },
    { identity: 'teacher_1', name: 'Host' },
  ];
  const order = meetingGalleryOrder({ people, presenters: ['teacher_1'], coPresenter: 'co', speaking: ['talk', 'co'], self: 'me' });
  assert.deepEqual(order.map((p) => p.identity), ['teacher_1', 'co', 'talk', 'me', 's2', 's10']);
  assert.equal(galleryPageSize('fill', false), 9);
  assert.equal(galleryPageSize('float', true), 2);
  const { teacherTileOrder } = await import('../src/lib/classSlots');
  const tiles = teacherTileOrder({ first: ['co'], speaking: ['a'], hands: [], pins: [], rotation: ['b'], pool: ['b'], studentSlots: 5, after: ['off1', 'co'] });
  assert.deepEqual(tiles, ['co', 'a', 'b', 'off1'], 'presenter panel: co-presenter first, camera-off people fill free slots');
});

test('staff meeting part 6: joiner layout uses the gallery and opens their tracks to everyone', () => {
  const room = read('src/components/classroom/ClassroomRoom.tsx');
  assert.match(room, /meetingFill \? \(\s*<MeetingGallery/);
  assert.match(room, /openToAll=\{isCo \|\| meeting\}/);
  assert.match(room, /presenterQuality=\{isCo\}/);
  assert.match(room, /firstIdentities=\{state\?\.staffMeeting/);
  const gal = read('src/components/classroom/MeetingGallery.tsx');
  assert.match(gal, /data-testid="meeting-tile-off"/, 'camera-off people still get a tile');
  assert.match(gal, /<TileBar identity=\{person\.identity\}/);
  assert.match(gal, /<VideoTrack trackRef=\{trackRef\}/);
  const priv = read('src/components/classroom/StudentMediaPrivacy.tsx');
  assert.match(priv, /galleryCam = spotlightCamWanted && gallerySet\.has\(p\.identity\)/);
});

// Dec 11 (owner): in a staff meeting a joiner messages the presenter or the co-presenter only.
test('staff meeting chat: joiners message the presenter or co-presenter only; the co-presenter replies', async () => {
  const { studentDirectAllowed } = await import('../src/lib/meetingChat');
  const base = { staffMeeting: true, coPresenterId: 'co' };
  assert.equal(studentDirectAllowed({ ...base, senderId: 'a', to: 'co' }), true, 'joiner → co-presenter');
  assert.equal(studentDirectAllowed({ ...base, senderId: 'a', to: 'b' }), false, 'joiner → joiner refused');
  assert.equal(studentDirectAllowed({ ...base, senderId: 'co', to: 'a' }), true, 'co-presenter replies');
  assert.equal(studentDirectAllowed({ ...base, senderId: 'co', to: 'co' }), false);
  assert.equal(studentDirectAllowed({ ...base, coPresenterId: null, senderId: 'a', to: 'b' }), false);
  assert.equal(studentDirectAllowed({ staffMeeting: false, coPresenterId: 'co', senderId: 'a', to: 'co' }), false, 'classes unchanged');
  const { chatAudience } = await import('../src/lib/chatAudience');
  const people = [
    { id: 't', role: 'TEACHER' as const, livekitIdentity: 'teacher_t' },
    { id: 'a', role: 'STUDENT' as const, livekitIdentity: 'student_a' },
    { id: 'co', role: 'STUDENT' as const, livekitIdentity: 'student_co' },
    { id: 'b', role: 'STUDENT' as const, livekitIdentity: 'student_b' },
  ];
  assert.deepEqual(chatAudience({ scope: 'DIRECT', senderParticipantId: 'a', recipientParticipantId: 'co' }, people).sort(), ['student_a', 'student_co', 'teacher_t']);
  const route = read('src/app/api/rooms/[code]/messages/route.ts');
  assert.match(route, /studentDirectAllowed\(/);
  assert.match(route, /You can message the presenter or the co-presenter only/);
  assert.match(route, /scope: 'DIRECT' as const, senderParticipantId: ctx\.participantId/);
  const chat = read('src/components/classroom/Chat.tsx');
  assert.match(chat, /data-testid="meeting-chat-to"/);
});

// Dec 11 (owner): the admin schedules staff meetings for chosen campuses; teachers
// join with name + campus and pick the meeting from a list (no code).
test('staff meeting schedule: campus list, running first, later today greyed, nothing before start', async () => {
  const { meetingOpenToCampus, joinListFor, dayInZone } = await import('../src/lib/staffJoin');
  assert.equal(meetingOpenToCampus([], 'CC'), true, 'empty = every campus');
  assert.equal(meetingOpenToCampus(['CC', 'AIRPORT'], 'AIRPORT'), true);
  assert.equal(meetingOpenToCampus(['CC'], 'AIRPORT'), false);
  const tz = 'Asia/Kolkata';
  const now = new Date('2026-12-11T06:00:00Z'); // 11:30 IST
  const m = (code: string, campuses: string[], scheduledAt: string | null, started: string | null) => ({
    code,
    name: code,
    presenter: 'P',
    meetingCampuses: campuses,
    scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
    meetingStartedAt: started ? new Date(started) : null,
  });
  const list = joinListFor(
    [
      m('LATER', ['CC'], '2026-12-11T10:30:00Z', null), // 16:00 IST today
      m('TOMORROW', ['CC'], '2026-12-12T04:30:00Z', null),
      m('RUN', [], null, '2026-12-11T05:50:00Z'),
      m('OTHERCAMPUS', ['AIRPORT'], null, '2026-12-11T05:00:00Z'),
      m('EARLY', ['CC'], '2026-12-11T09:00:00Z', null),
    ],
    'CC',
    now,
    tz
  );
  assert.deepEqual(list.running.map((x) => x.code), ['RUN']);
  assert.deepEqual(list.later.map((x) => x.code), ['EARLY', 'LATER'], 'today only, by time');
  assert.equal(dayInZone(new Date('2026-12-11T19:00:00Z'), tz), '2026-12-12', 'IST day boundary');
  const join = read('src/app/api/join-teacher/route.ts');
  assert.match(join, /meetingOpenToCampus\(room\.meetingCampuses, camp\.name\)/);
  assert.match(join, /This meeting has not started yet/);
  const lib = read('src/lib/staffMeeting.ts');
  assert.match(lib, /meetingStartedAt: null \}, data: \{ meetingStartedAt: new Date\(\) \}/, 'start a scheduled meeting once');
  assert.match(lib, /End the meeting that is running before you start another one/);
  assert.match(read('src/app/api/admin/staff-meetings/route.ts'), /meetingStartedAt: \{ not: null \}/, 'Live lists started meetings only');
  const form = read('src/components/staff/StaffJoinForm.tsx');
  assert.doesNotMatch(form, /staff-code|Meeting code/, 'no code on the join form');
  assert.match(form, /\/api\/join-teacher\/meetings\?campus=/);
});

// Dec 11 Part B: the admin schedules staff meetings (Timetable tab, Schedule privilege).
test('staff meeting schedule part B: admin input, status, edit/cancel only before start', async () => {
  const { parseStaffSchedule, adminMeetingStatus } = await import('../src/lib/staffScheduleInput');
  const tz = 'Asia/Kolkata';
  const now = new Date('2026-12-11T06:00:00Z'); // 11:30 IST
  const ok = parseStaffSchedule({ teacherId: 't1', date: '2026-12-11', time: '16:00', title: '  Science dept  ', campuses: ['A'] }, tz, now);
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.value.scheduledAt.toISOString(), '2026-12-11T10:30:00.000Z', '16:00 IST is school time');
    assert.equal(ok.value.title, 'Science dept');
    assert.deepEqual(ok.value.campuses, ['A']);
  }
  const err = (b: unknown) => {
    const r = parseStaffSchedule(b, tz, now);
    return r.ok ? '' : r.error;
  };
  assert.equal(err({ date: '2026-12-11', time: '16:00' }), 'Choose the presenter.');
  assert.equal(err({ teacherId: 't1', date: '', time: '16:00' }), 'Choose the date.');
  assert.equal(err({ teacherId: 't1', date: '2026-12-11', time: '25:00' }), 'Choose the start time.');
  assert.equal(err({ teacherId: 't1', date: '2026-12-11', time: '09:00' }), 'This time has already passed.');
  assert.equal(err({ teacherId: 't1', date: '2028-01-01', time: '09:00' }), 'Schedule within the next year.');
  assert.ok(parseStaffSchedule({ teacherId: 't1', date: '2026-12-11', time: '11:29' }, tz, now).ok, 'the current minute is fine');

  assert.equal(adminMeetingStatus({ scheduledAt: new Date('2026-12-11T10:30:00Z'), meetingStartedAt: null }, now), 'scheduled');
  assert.equal(adminMeetingStatus({ scheduledAt: new Date('2026-12-11T05:00:00Z'), meetingStartedAt: null }, now), 'missed');
  assert.equal(adminMeetingStatus({ scheduledAt: new Date('2026-12-11T05:00:00Z'), meetingStartedAt: now }, now), 'running');

  const lib = read('src/lib/staffMeeting.ts');
  assert.match(lib, /export async function editScheduledMeeting/);
  assert.match(lib, /export async function cancelScheduledMeeting/);
  // Edit / cancel re-check "not started" inside the write, so a Start at the same moment wins.
  assert.equal((lib.match(/where: \{ id: room\.id, status: \{ not: 'ENDED' \}, meetingStartedAt: null \}/g) || []).length, 2);
  assert.match(lib, /tx\.participant\.updateMany\(\{\s*where: \{ roomId: room\.id, role: 'TEACHER' \}/, 'host seat follows a new presenter');
  for (const p of ['src/app/api/admin/staff-meetings/schedule/route.ts', 'src/app/api/admin/staff-meetings/schedule/[code]/route.ts']) {
    const src = read(p);
    assert.match(src, /requireAdminApi\('schedule'\)/);
    assert.match(src, /cleanMeetingCampuses/);
  }
  assert.match(read('src/app/api/admin/staff-meetings/schedule/route.ts'), /canStaffMeeting: true, disabled: false/, 'only allowed presenters');
  const ui = read('src/components/admin/StaffMeetingSchedule.tsx');
  for (const id of ['staff-schedule-form', 'staff-schedule-presenter', 'staff-schedule-campus-all', 'staff-schedule-item', 'staff-schedule-edit', 'staff-schedule-cancel']) {
    assert.match(ui, new RegExp(`data-testid="${id}"`));
  }
  assert.match(read('src/app/admin/timetable/page.tsx'), /<StaffMeetingSchedule \/>/);
});
