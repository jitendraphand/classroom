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
  assert.match(read('src/lib/staffJoinPaths.ts'), /staffJoinPath[\s\S]*\/join-teacher\//);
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
  assert.match(f, /disabled=\{busy \|\| !ready\}/, 'no plain-HTML submit before hydration');
  assert.match(read('src/app/join-teacher/[code]/page.tsx'), /code=\{code \|\| undefined\}/);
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
