import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FULLSCREEN_ASK_KEEP_MS, fullscreenAskKey, shouldAskFullscreen } from '../src/lib/fullscreenAsk';

test('full screen ask (Dec 14): once per class in the tab, not after a rejoin', () => {
  const now = 1_700_000_000_000;
  assert.equal(shouldAskFullscreen(null, now), true, 'first time');
  assert.equal(shouldAskFullscreen(String(now - 60_000), now), false, 'answered a minute ago: a rejoin does not ask');
  assert.equal(shouldAskFullscreen(String(now - FULLSCREEN_ASK_KEEP_MS - 1), now), true, 'a later class asks again');
  assert.equal(shouldAskFullscreen('junk', now), true);
  assert.equal(shouldAskFullscreen(String(now + 3_600_000), now), true, 'a clock far ahead is not trusted');
  assert.equal(fullscreenAskKey('ab12'), 'egk-full-ask:AB12');
});

test('full screen ask (Dec 14): the class view checks and stores the answer', () => {
  const room = readFileSync(join(__dirname, '../src/components/classroom/ClassroomRoom.tsx'), 'utf8');
  assert.match(room, /!fullscreenAskedBefore\(code\)\) setFullAskState\(true\)/);
  assert.match(room, /if \(!on\) rememberFullscreenAnswer\(code\)/);
});
