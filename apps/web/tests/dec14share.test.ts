import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dropParkedShare, hasParkedShare, parkShare, takeParkedShare } from '../src/lib/sharePark';

class FakeTrack {
  readyState: 'live' | 'ended' = 'live';
  stopped = 0;
  private listeners: Array<() => void> = [];
  stop() {
    this.stopped += 1;
    this.readyState = 'ended';
  }
  addEventListener(_t: string, fn: () => void) {
    this.listeners.push(fn);
  }
  removeEventListener(_t: string, fn: () => void) {
    this.listeners = this.listeners.filter((f) => f !== fn);
  }
  end() {
    this.readyState = 'ended';
    for (const f of [...this.listeners]) f();
  }
}
const t = () => new FakeTrack() as unknown as MediaStreamTrack & FakeTrack;

test('share park: a live share parked on unmount is taken back whole, without being stopped', () => {
  const video = t();
  const audio = t();
  parkShare({ video, audio, surface: 'browser', videoMode: false }, 60_000);
  assert.equal(hasParkedShare(), true);
  const got = takeParkedShare();
  assert.equal(got?.video, video);
  assert.equal(got?.audio, audio);
  assert.equal(got?.surface, 'browser');
  assert.equal(video.stopped, 0);
  assert.equal(hasParkedShare(), false);
  assert.equal(takeParkedShare(), null);
});

test('share park: Stop sharing during the rejoin, or the time limit, ends the capture', async () => {
  const video = t();
  const audio = t();
  parkShare({ video, audio, surface: 'window', videoMode: false }, 60_000);
  video.end();
  assert.equal(hasParkedShare(), false);
  assert.equal(audio.stopped, 1);
  assert.equal(takeParkedShare(), null);

  const v2 = t();
  parkShare({ video: v2, audio: null, surface: 'monitor', videoMode: false }, 5);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(v2.stopped, 1);
  assert.equal(takeParkedShare(), null);
});

test('share park: dead tab sound is dropped, the picture still comes back; drop stops all', () => {
  const video = t();
  const audio = t();
  parkShare({ video, audio, surface: 'browser', videoMode: true }, 60_000);
  audio.readyState = 'ended';
  const got = takeParkedShare();
  assert.equal(got?.audio, null);
  assert.equal(got?.videoMode, true);

  const v3 = t();
  parkShare({ video: v3, audio: null, surface: 'browser', videoMode: false }, 60_000);
  dropParkedShare();
  assert.equal(v3.stopped, 1);
  assert.equal(hasParkedShare(), false);
});

test('share rejoin: published tracks are clones, the room keeps the stage on a rejoin token', () => {
  const room = readFileSync(join(__dirname, '../src/components/classroom/ClassroomRoom.tsx'), 'utf8');
  assert.match(room, /new LocalAudioTrack\(shareAudio\.clone\(\)/);
  assert.match(room, /mask \? mask\.track : media\.clone\(\)/);
  assert.match(room, /parkShareForRejoin\(/);
  assert.match(room, /takeParkedShare\(\)/);
  assert.match(room, /\/token\?rejoin=1/);
  const tok = readFileSync(join(__dirname, '../src/app/api/rooms/[code]/token/route.ts'), 'utf8');
  assert.match(tok, /if \(!rejoin\) await clearStage\(code\)/);
});

test('share sound: teacher and co-presenter share audio go out as music with RED, no DTX', () => {
  const room = readFileSync(join(__dirname, '../src/components/classroom/ClassroomRoom.tsx'), 'utf8');
  const blocks = [...room.matchAll(/source: Track\.Source\.ScreenShareAudio,([\s\S]{0,800}?)\}\)/g)].map((m) => m[1]);
  assert.equal(blocks.length, 2);
  for (const b of blocks) {
    assert.match(b, /audioPreset: AudioPresets\.music/);
    assert.match(b, /dtx: false/);
    assert.match(b, /red: true/);
  }
});
