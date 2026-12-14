import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('teacher is asked about full screen when the class opens (Dec 1; once per class in the tab since Dec 14)', () => {
  const room = readFileSync('src/components/classroom/ClassroomRoom.tsx', 'utf8');
  assert.match(room, /if \(isTeacher && fullscreenSupported\(\) && !isFullscreenNow\(\) && !fullscreenAskedBefore\(code\)\) setFullAskState\(true\);/);
  assert.match(room, /data-testid="fullscreen-ask"/);
  // The click itself enters full screen (browsers need the gesture). The
  // answer is kept only for this tab (sessionStorage), never across tabs.
  assert.match(room, /setFullAsk\(false\);\n\s+void enterFullscreen\(\);/);
  assert.doesNotMatch(room, /fullAsk[^\n]*localStorage/);
});
