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
  assert.match(lib, /staffJoinPath[\s\S]*\/join-teacher\//);
  const api = read('src/app/api/teacher/staff-meeting/route.ts');
  assert.match(api, /getTeacherSession/);
  assert.match(api, /startStaffMeeting/);
  const card = read('src/components/teacher/StaffMeetingCard.tsx');
  assert.match(card, /if \(!allowed && !meeting\) return null/);
  assert.match(card, /\/api\/rooms\/\$\{meeting\.code\}\/end/);
  assert.match(read('src/app/teacher/dashboard/page.tsx'), /<StaffMeetingCard onOpen=\{go\} \/>/);
});
