import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeYtPacket, decodeYtState, expectedPos, ytViewAt, type YtState } from '../src/lib/youtubeLogic';

const src = (p: string) => readFileSync(join(__dirname, '../src', p), 'utf8');

test('yt start (Dec 14): a new video waits paused at its start for the teacher\'s player', () => {
  const s: YtState = { id: 'dQw4w9WgXcQ', session: 's1', playing: false, pos: 30, at: 1000, rate: 1, n: 2, cue: true };
  const v = ytViewAt(s, 9000)!;
  assert.equal(v.playing, false);
  assert.equal(v.cue, true);
  assert.equal(expectedPos(v, 5000), 30, 'students do not move while the teacher loads');
  assert.equal(decodeYtState(JSON.stringify(s))?.cue, true);
  assert.equal(decodeYtPacket({ t: 'yt', v })?.v?.cue, true);
  // Older state without the flag still decodes the same as before.
  const old = decodeYtState(JSON.stringify({ ...s, cue: undefined }))!;
  assert.equal('cue' in old, false);
  assert.equal('cue' in ytViewAt({ ...s, playing: true }, 2000)!, false, 'playing clears the wait');
});

test('yt start (Dec 14): the route starts paused, the first sync ends the wait; the teacher reports stalls', () => {
  const route = src('app/api/rooms/[code]/youtube/route.ts');
  assert.match(route, /playing: false, pos: link\.start,[^\n]*cue: true/);
  assert.match(route, /const \{ cue: _cue, \.\.\.rest \} = cur;/);
  const stage = src('components/classroom/YoutubeStage.tsx');
  assert.match(stage, /autoplay: h\.view\.playing \|\| \(isTeacher && h\.view\.cue\) \? 1 : 0/);
  assert.match(stage, /e\.data === S_BUFFERING && lastSent\.current\?\.s\.playing/);
  assert.match(stage, /send\(false, q\.getCurrentTime\(\), q\.getPlaybackRate\(\)\)/);
  assert.match(stage, /p\.cueVideoById\(/);
});
