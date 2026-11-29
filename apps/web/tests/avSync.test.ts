import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('lip sync: camera and mic are published in one stream, and the SFU keeps streams together', () => {
  const pub = readFileSync('src/components/classroom/SelectivePublisher.tsx', 'utf8');
  assert.match(pub, /export const AV_STREAM = 'av';/);
  // Teacher camera, student camera and the microphone all carry it.
  assert.equal((pub.match(/stream: AV_STREAM,/g) || []).length, 3);
  for (const f of ['../../infra/livekit.example.yaml', '../../infra/livekit-media.example.yaml']) {
    const yaml = readFileSync(f, 'utf8');
    assert.match(yaml, /^room:\n(?:  #.*\n)*  sync_streams: true$/m, f);
  }
});

test('lip sync on desktops: the camera waits as long as noise removal holds the microphone', async () => {
  const { dueFrames } = await import('../src/lib/videoDelay');
  const { voiceDelayEstimateMs } = await import('../src/lib/audio/voiceSettings');
  const q = [{ at: 0 }, { at: 33 }, { at: 66 }];
  assert.equal(dueFrames(q, 50, 40), 1); // only the first frame has waited 40 ms
  assert.equal(dueFrames(q, 200, 40), 3);
  assert.equal(dueFrames(q, 10, 0), 1); // no delay: passes straight through
  assert.equal(voiceDelayEstimateMs({ denoiser: null, focus: false, browserNs: true }), 0); // phones, plain mic
  assert.equal(voiceDelayEstimateMs({ denoiser: 'rnnoise', focus: true, browserNs: false }), 55);
  assert.equal(voiceDelayEstimateMs({ denoiser: 'gtcrn', focus: false, browserNs: false }), 45);
  const pub = readFileSync('src/components/classroom/SelectivePublisher.tsx', 'utf8');
  assert.match(pub, /isMobileOs\(navigator\.userAgent \|\| '', navigator\.maxTouchPoints \|\| 0\) \? null : delayedVideoTrack\(clone, voiceDelayMs\)/);
  const vp = readFileSync('src/lib/audio/voiceProcessor.ts', 'utf8');
  assert.match(vp, /activeVoiceDelayMs = voiceDelayEstimateMs\(plan\);/);
  assert.equal((vp.match(/\n\s+activeVoiceDelayMs = 0;/g) || []).length, 2); // plain mic and fall-back
});
