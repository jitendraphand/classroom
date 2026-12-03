import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { startClassSchema } from '../src/lib/teacherStartSchema';
import { audiencesOverlap } from '../src/lib/grades';
import { APP_NAME } from '../src/hooks/useDocumentTitle';

const src = (p: string) => readFileSync(`src/${p}`, 'utf8');

test('#94 product name is e-Gurukul everywhere a title is built', () => {
  assert.equal(APP_NAME, 'e-Gurukul');
  assert.match(src('app/layout.tsx'), /default: 'e-Gurukul', template: '%s · e-Gurukul'/);
  assert.match(src('components/layout/AppHeader.tsx'), /\/brand\/gurukul-mark\.png/);
  assert.match(src('components/layout/AppHeader.tsx'), /bg-white/);
  for (const f of ['brand/gurukul-logo.png', 'brand/gurukul-mark.png', 'brand/icon-256.png', 'apple-touch-icon.png'])
    assert.ok(existsSync(`public/${f}`), f);
  assert.ok(!existsSync('public/favicon.svg'), 'old "C" favicon removed');
});

test('#90 extra-class start can ask about the open timetabled class', () => {
  const body = startClassSchema.parse({ kind: 'adhoc', grade: '6', campuses: ['X'], divisions: ['A'], checkTimetable: true });
  assert.equal(body.kind === 'adhoc' && body.checkTimetable, true);
  // Older apps send no flag: no question, same behaviour as before.
  const old = startClassSchema.parse({ kind: 'adhoc', grade: '6', campus: 'X', divisions: ['A'] });
  assert.equal(old.kind === 'adhoc' && old.checkTimetable, undefined);
  const cs = src('lib/classSessions.ts');
  assert.match(cs, /if \(input\.checkTimetable\) \{/);
  assert.match(cs, /phaseOf\(o, now, early\) === 'open' && audiencesOverlap\(o, audience\)/);
  assert.match(cs, /This is your \$\{match\.startLabel\} \$\{match\.subject\} class\. Open it instead\?/);
  assert.match(src('app/api/teacher/sessions/start/route.ts'), /timetableMatch: e\.match/);
  const dash = src('app/teacher/dashboard/page.tsx');
  assert.match(dash, /checkTimetable: true/);
  assert.match(dash, /checkTimetable: false/);
  assert.match(dash, /kind: 'scheduled', key \}/);
});

test('#90 overlap: same grade and a shared campus and division', () => {
  const slot = { campus: 'AIRPORT', grade: '6', divisions: ['A', 'B'], allDivisions: false };
  assert.ok(audiencesOverlap(slot, { campus: 'AIRPORT', grade: '6', divisions: ['B'], allDivisions: false }));
  assert.ok(!audiencesOverlap(slot, { campus: 'AIRPORT', grade: '6', divisions: ['C'], allDivisions: false }));
  assert.ok(!audiencesOverlap(slot, { campus: 'AIRPORT', grade: '7', divisions: ['A'], allDivisions: false }));
  assert.ok(!audiencesOverlap(slot, { campus: 'CITY', grade: '6', divisions: ['A'], allDivisions: false }));
});
