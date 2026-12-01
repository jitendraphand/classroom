import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('teacher is asked about full screen every time the class opens (Dec 1)', () => {
  const room = readFileSync('src/components/classroom/ClassroomRoom.tsx', 'utf8');
  assert.match(room, /if \(isTeacher && fullscreenSupported\(\) && !isFullscreenNow\(\)\) setFullAsk\(true\);/);
  assert.match(room, /data-testid="fullscreen-ask"/);
  // The click itself enters full screen (browsers need the gesture); nothing is remembered.
  assert.match(room, /setFullAsk\(false\);\n\s+void enterFullscreen\(\);/);
  assert.doesNotMatch(room, /fullAsk[^\n]*localStorage/);
});
