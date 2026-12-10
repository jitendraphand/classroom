import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeMicBlocked, encodeMicBlocked, micBlockedLabel, micBlockedTitle, parseMicBlockKind } from '../src/lib/micBlocked';
import { buildMediaIssue, detectPermissionBrowser, permissionDeniedHint, permissionDeniedSteps } from '../src/lib/permissions';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const SAMSUNG = 'Mozilla/5.0 (Linux; Android 13; SM-A515F) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Mobile Safari/537.36';

test('Part 2: mic-blocked value round-trips and rejects junk', () => {
  assert.equal(decodeMicBlocked(encodeMicBlocked('denied', 1)), 'denied');
  assert.equal(decodeMicBlocked(encodeMicBlocked('in-use', 1)), 'in-use');
  assert.equal(decodeMicBlocked('{"k":"evil"}'), null);
  assert.equal(decodeMicBlocked('not json'), null);
  assert.equal(decodeMicBlocked(undefined), null);
  assert.equal(parseMicBlockKind('denied'), 'denied');
  assert.equal(parseMicBlockKind(5), null);
});

test('Part 2: teacher labels say what is wrong', () => {
  assert.equal(micBlockedLabel(null), null);
  assert.equal(micBlockedLabel('denied'), 'Mic blocked');
  assert.equal(micBlockedLabel('in-use'), 'Mic busy');
  assert.equal(micBlockedLabel('not-found'), 'No mic');
  assert.match(micBlockedTitle('denied'), /will not be heard/);
});

test('Part 2: Samsung Internet gets its own steps; Android Chrome keeps its own', () => {
  assert.equal(detectPermissionBrowser(SAMSUNG), 'samsung-android');
  assert.equal(detectPermissionBrowser(ANDROID_CHROME), 'chrome-android');
  const s = permissionDeniedSteps('microphone', 'samsung-android');
  assert.ok(s.length >= 3);
  assert.match(s.join(' '), /Sites and downloads/);
  assert.match(s.join(' '), /Samsung Internet → Permissions → Microphone/);
  assert.doesNotMatch(s.join(' '), /tune/);
});

test('Part 2: the unblock hint comes as numbered steps; other hints do not', () => {
  for (const b of ['chrome-android', 'samsung-android', 'ios-chrome', 'ios-safari', 'desktop-chromium', 'firefox', 'safari-mac', 'in-app', 'other'] as const) {
    const steps = permissionDeniedSteps('microphone', b);
    assert.ok(steps.length >= 2, b);
    assert.equal(permissionDeniedHint('microphone', b), steps.join(' '));
  }
  const blocked = buildMediaIssue({ media: 'microphone', err: { name: 'NotAllowedError' }, permState: 'denied', ua: ANDROID_CHROME });
  assert.equal(blocked.kind, 'denied');
  assert.deepEqual(blocked.steps, permissionDeniedSteps('microphone', 'chrome-android'));
  const busy = buildMediaIssue({ media: 'microphone', err: { name: 'NotReadableError' }, ua: ANDROID_CHROME });
  assert.equal(busy.steps, undefined);
  const banner = read('src/components/classroom/PermissionBanner.tsx');
  assert.match(banner, /permission-steps-/);
  assert.match(banner, /<ol/);
});

test('Part 2: student reports over HTTP; teacher-only /state field; roster chip and tile mark', () => {
  const route = read('src/app/api/rooms/[code]/mic-blocked/route.ts');
  assert.match(route, /access\.mode !== 'student'/);
  assert.match(route, /studentActionLimited\('micBlocked'/);
  assert.match(route, /hdel\(keys\.micBlocked/);
  assert.match(route, /nudgeRoomState\(room\.code, 'teacher'\)/);
  const state = read('src/app/api/rooms/[code]/state/route.ts');
  assert.match(state, /isTeacher \? redis\.hgetall\(keys\.micBlocked\(code\)\)/);
  assert.match(state, /micBlocked: decodeMicBlocked\(micBlockedRaw\[p\.id\]\)/);
  assert.match(read('src/lib/teacherRoom.ts'), /keys\.micBlocked\(code\)/);
  // Clearing needs proof: granted permission or a live mic, never a dismissed notice.
  const hook = read('src/components/classroom/useMicBlockedReport.ts');
  assert.match(hook, /q\.state === 'granted'/);
  assert.match(hook, /micLive && !micIssue/);
  // Reported on joining too, from the browser setting, before anyone tries the mic.
  assert.match(hook, /if \(q\.state === 'denied'\) send\.current\('denied'\)/);
  assert.match(hook, /addEventListener\('change', onChange\)/);
  assert.match(read('src/components/classroom/ClassroomRoom.tsx'), /useMicBlockedReport\(code, !isTeacher, micIssue, localMicLive\)/);
  assert.match(read('src/components/classroom/TeacherRoster.tsx'), /data-testid="roster-mic-blocked"/);
  assert.match(read('src/components/classroom/TileControls.tsx'), /data-testid="tile-mic-blocked"/);
});
