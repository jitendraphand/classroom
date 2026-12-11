import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('both teacher rosters expose Remove via the scoped leave endpoint (no Deny: no waiting room)', () => {
  for (const file of ['ClassroomRoom', 'TeacherShareHud']) {
    const src = readFileSync(`src/components/classroom/${file}.tsx`, 'utf8');
    assert.doesNotMatch(src, /aria-label=\{`Deny /);
  }
  // Main roster (Nov 29): a symbol at the end of the row, two taps.
  // Dec 1: one roster component, shown in class and in the share window.
  const room = readFileSync('src/components/classroom/TeacherRoster.tsx', 'utf8');
  assert.match(room, /<RemoveStudentButton name=\{p\.displayName\} onRemove=\{\(\) => void onRemove\(p\.id\)\} \/>\n\s+<\/span>/);
  assert.match(room, /`Tap again to remove \$\{name\} from the class`/);
  assert.match(room, /<IconUserMinus size=\{ROSTER_ICON\} \/>/);
  assert.match(readFileSync('src/components/classroom/ClassroomRoom.tsx', 'utf8'), /onRemove=\{\(id\) => removeStudent\(id\)\}/);
  assert.match(readFileSync('src/components/classroom/TeacherShareHud.tsx', 'utf8'), /\{roster\}/);
  const leave = readFileSync('src/app/api/rooms/[code]/leave/route.ts', 'utf8');
  // Room teacher, or a staff meeting's co-presenter (never themselves; Dec 11 Part 5).
  assert.match(leave, /if \(!who \|\| !mayRemove\(who, participantId\)\) return/);
  assert.match(leave, /roomId: room.id, role: 'STUDENT'/);
  assert.match(leave, /status: 'LEFT'/);
  assert.match(leave, /removeLiveKitParticipant/);
});
test('a removed student sees it on the joining page and can join again', () => {
  const lobby = readFileSync('src/app/join/[code]/page.tsx', 'utf8');
  assert.ok(lobby.indexOf('waiting && roomInfo?.meLeft') < lobby.indexOf('waiting && lobbyEnded'));
  assert.match(lobby, /You were removed from the class/);
});
