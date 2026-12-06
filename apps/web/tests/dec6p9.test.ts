import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  decodeYtPacket,
  decodeYtState,
  expectedPos,
  needsSeek,
  parseStartTime,
  parseYoutubeUrl,
  ytErrorText,
  ytViewAt,
  type YtState,
} from '../src/lib/youtubeLogic';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ID = 'dQw4w9WgXcQ';

test('YouTube links of every common shape', () => {
  for (const u of [
    `https://www.youtube.com/watch?v=${ID}`,
    `youtube.com/watch?v=${ID}&list=PL123&index=2`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}`,
    `https://youtu.be/${ID}?si=abc`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/live/${ID}?feature=share`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    ID,
  ]) {
    assert.deepEqual(parseYoutubeUrl(u), { id: ID, start: 0 }, u);
  }
  assert.deepEqual(parseYoutubeUrl(`https://youtu.be/${ID}?t=90`), { id: ID, start: 90 });
  assert.deepEqual(parseYoutubeUrl(`https://www.youtube.com/watch?v=${ID}&t=1m30s`), { id: ID, start: 90 });
  assert.equal(parseStartTime('1h2m3s'), 3723);
  assert.equal(parseStartTime('abc'), 0);
  // Not a video.
  for (const u of ['', 'hello', 'https://evil.example/watch?v=' + ID, 'https://youtube.com.evil.example/watch?v=' + ID, 'https://www.youtube.com/@channel', 'https://www.youtube.com/watch?v=short', 'javascript:alert(1)', 'https://www.youtube.com/playlist?list=PL1']) {
    assert.equal(parseYoutubeUrl(u), null, u);
  }
});

const st: YtState = { id: ID, session: 's1', playing: true, pos: 10, at: 1_000, rate: 1, n: 1 };

test('position as of the answer; paused stays put; speed counts', () => {
  assert.equal(ytViewAt(st, 6_000)!.pos, 15);
  assert.equal(ytViewAt({ ...st, rate: 2 }, 6_000)!.pos, 20);
  assert.equal(ytViewAt({ ...st, playing: false }, 60_000)!.pos, 10);
  assert.equal(ytViewAt(null, 1), null);
  const v = ytViewAt(st, 1_000)!;
  assert.equal(expectedPos(v, 3_000), 13);
  assert.equal(expectedPos({ ...v, playing: false }, 3_000), 10);
});

test('students correct drift beyond 2 s playing, 0.6 s paused', () => {
  const v = ytViewAt(st, 1_000)!;
  assert.ok(!needsSeek(v, 11.5, 0));
  assert.ok(needsSeek(v, 12.5, 0));
  assert.ok(needsSeek(v, 7.9, 0));
  const p = { ...v, playing: false };
  assert.ok(!needsSeek(p, 10.5, 5_000));
  assert.ok(needsSeek(p, 11, 5_000));
});

test('stored state and packets decode safely', () => {
  assert.deepEqual(decodeYtState(JSON.stringify(st)), st);
  assert.equal(decodeYtState('nope'), null);
  assert.equal(decodeYtState(JSON.stringify({ ...st, id: '<script>' })), null);
  assert.equal(decodeYtState(JSON.stringify({ ...st, rate: 9 }))!.rate, 1);
  assert.deepEqual(decodeYtPacket({ t: 'yt', v: null }), { t: 'yt', v: null });
  assert.equal(decodeYtPacket({ t: 'yt', v: { id: 'bad' } }), null);
  assert.equal(decodeYtPacket({ t: 'wb' }), null);
  assert.equal(decodeYtPacket({ t: 'yt', v: { id: ID, playing: true, pos: -5, rate: 1, n: 2 } })!.v!.pos, 0);
});

test('error texts', () => {
  assert.match(ytErrorText(150, true), /Pick another video/);
  assert.match(ytErrorText(101, false), /cannot be played inside the class/);
  assert.match(ytErrorText(100, false), /removed or is private/);
});

test('teacher-only route; server-sent packets; session scoped', () => {
  const route = read('src/app/api/rooms/[code]/youtube/route.ts');
  assert.match(route, /getTeacherSession\(\)/);
  assert.match(route, /room\.teacherId !== teacher\.id/);
  assert.match(route, /parseYoutubeUrl\(body\.url\)/);
  assert.match(route, /cur\.n !== body\.n/);
  const srv = read('src/lib/youtubeServer.ts');
  assert.match(srv, /s\.session === session/);
  assert.match(srv, /topic: YT_TOPIC/);
  const comp = read('src/components/classroom/YoutubeStage.tsx');
  assert.match(comp, /senderKind\(participant\?\.identity\) !== 'server'/);
  assert.match(comp, /YT_EMBED_HOST/);
  assert.match(read('src/lib/youtubeLogic.ts'), /youtube-nocookie\.com/);
  const state = read('src/app/api/rooms/[code]/state/route.ts');
  assert.match(state, /youtube: ytViewAt\(youtube, Date\.now\(\)\)/);
});
