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
