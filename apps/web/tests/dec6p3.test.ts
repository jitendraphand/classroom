import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mustWaitForVisible, SHARE_NEEDS_PIP } from '../src/lib/mediaVisibility';

const WIN_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const IPAD_DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

test('#113: computers open camera / mic while the class tab is hidden (share toolbar); iPhone / iPad wait', () => {
  assert.equal(mustWaitForVisible({ hidden: true, ua: WIN_CHROME }), false);
  assert.equal(mustWaitForVisible({ hidden: true, ua: IPHONE, maxTouchPoints: 5 }), true);
  assert.equal(mustWaitForVisible({ hidden: true, ua: IPAD_DESKTOP_UA, maxTouchPoints: 5 }), true);
  assert.equal(mustWaitForVisible({ hidden: false, ua: IPHONE, maxTouchPoints: 5 }), false);
  const sp = readFileSync('src/components/classroom/SelectivePublisher.tsx', 'utf8');
  assert.doesNotMatch(sp, /document\.visibilityState === 'hidden'\) return;\n\s*const secure/);
  assert.equal((sp.match(/waitForVisibleNow\(\)/g) || []).length >= 4, true);
});

test('#113: one stuck publish step no longer blocks later mic / camera changes', async () => {
  const mod = await import('../src/components/classroom/localPublish');
  const order: string[] = [];
  const realSetTimeout = globalThis.setTimeout;
  // Shorten the watchdog for the test.
  (globalThis as { setTimeout: typeof setTimeout }).setTimeout = ((fn: () => void, ms?: number) =>
    realSetTimeout(fn, ms === mod.PUBLISH_STEP_MAX_MS ? 20 : ms)) as typeof setTimeout;
  try {
    void mod.enqueueLocalPublish(() => new Promise<void>(() => order.push('stuck'))); // never settles
    await mod.enqueueLocalPublish(async () => {
      order.push('mute');
    });
  } finally {
    (globalThis as { setTimeout: typeof setTimeout }).setTimeout = realSetTimeout;
  }
  assert.deepEqual(order, ['stuck', 'mute']);
});

test('#113: a muted mic is silent on the wire (muted, paused, sender empty)', async () => {
  const { silenceMutedMic, micLeaking, resumeMic } = await import('../src/components/classroom/localPublish');
  const sender = { track: { id: 'mic' } as unknown };
  const t = {
    isMuted: false,
    isUpstreamPaused: false,
    sender,
    async mute() { this.isMuted = true; },
    async unmute() { this.isMuted = false; },
    async pauseUpstream() { this.isUpstreamPaused = true; sender.track = null; },
    async resumeUpstream() { this.isUpstreamPaused = false; sender.track = { id: 'mic' }; },
  };
  const track = t as never;
  assert.equal(micLeaking(track), true);
  await silenceMutedMic(track);
  assert.equal(micLeaking(track), false);
  // A processor change put the mic back on the sender while "paused": caught and fixed.
  sender.track = { id: 'processed' };
  assert.equal(micLeaking(track), true);
  await silenceMutedMic(track);
  assert.equal(micLeaking(track), false);
  await resumeMic(track);
  assert.equal(t.isMuted || t.isUpstreamPaused, false);
});

test('#113: self-check, sound duck and the share block', () => {
  const sp = readFileSync('src/components/classroom/SelectivePublisher.tsx', 'utf8');
  assert.match(sp, /micLeaking\(mic\)/);
  assert.match(sp, /setCamRecoveryTick/);
  assert.match(sp, /!camOpeningRef\.current/);
  const duck = readFileSync('src/components/classroom/useMicDuck.ts', 'utf8');
  assert.match(duck, /!mic\.isMuted/);
  assert.match(duck, /silenceMutedMic\(a\.mic\)/);
  const room = readFileSync('src/components/classroom/ClassroomRoom.tsx', 'utf8');
  assert.match(room, /if \(!supportsDocumentPip\(\)\) \{\s*setHudNotice\(SHARE_NEEDS_PIP\)/);
  assert.match(SHARE_NEEDS_PIP, /Chrome or Edge/);
});
