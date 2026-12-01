import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('chat and roster may cover the control bar; students resize their chat (Dec 1)', () => {
  const room = readFileSync('src/components/classroom/ClassroomRoom.tsx', 'utf8');
  for (const key of ['teacher_roster', 'teacher_chat', 'student_chat_v3']) {
    const at = room.indexOf(`storageKey="${key}"`);
    assert.ok(at > 0, key);
    assert.match(room.slice(at, at + 600), /coverBars/, key);
  }
  const student = room.slice(room.indexOf('storageKey="student_chat_v3"'), room.indexOf('storageKey="student_chat_v3"') + 600);
  assert.match(student, /resizable/);
  const fp = readFileSync('src/components/classroom/FloatingPanel.tsx', 'utf8');
  assert.match(fp, /return coverRef\.current \? \{ \.\.\.b, bottom: 0, right: 0 \} : b;/);
  assert.match(fp, /const FLOAT_Z_COVER = 115;/);
});
