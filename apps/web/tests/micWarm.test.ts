import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { keepMicWarmOnMute, phoneLikeDevice } from '../src/lib/micWarm';

const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

test('instant unmute: computers keep a self-muted mic published (muted)', () => {
  assert.equal(keepMicWarmOnMute({ mutedByTeacher: false, ua: WIN }), true);
  assert.equal(keepMicWarmOnMute({ mutedByTeacher: false, ua: IPAD, maxTouchPoints: 0 }), true); // a real Mac
});

test('teacher mutes and phones / tablets still release the mic', () => {
  assert.equal(keepMicWarmOnMute({ mutedByTeacher: true, ua: WIN }), false);
  assert.equal(keepMicWarmOnMute({ mutedByTeacher: false, ua: ANDROID }), false);
  assert.equal(phoneLikeDevice(IPAD, 5), true); // iPadOS reports a Mac user agent
});

test('SelectivePublisher mutes the warm track instead of unpublishing it', () => {
  const src = readFileSync('src/components/classroom/SelectivePublisher.tsx', 'utf8');
  assert.match(src, /keepMicWarmOnMute\(\{/);
  assert.match(src, /if \(!warm\.isMuted\) await warm\.mute\(\);/);
  // Unmute of the warm track is the existing unmute() at the end of the effect.
  assert.match(src, /if \(mine\?\.isMuted\) await mine\.unmute\(\);/);
});
