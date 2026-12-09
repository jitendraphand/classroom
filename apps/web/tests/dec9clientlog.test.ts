import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CLIENT_LOG_MAX_BATCH,
  CLIENT_LOG_MAX_KEYS,
  clientLogRetentionDays,
  describeUserAgent,
  parseClientLogBatch,
  sanitizeClientLogData,
} from '../src/lib/clientLogLogic';

const src = (p: string) => readFileSync(join(__dirname, '..', 'src', p), 'utf8');

test('Part J: data keeps only short flat technical values (no free text)', () => {
  assert.deepEqual(sanitizeClientLogData({ err: 'NotAllowedError', on: true, ms: 12.34567 }), {
    err: 'NotAllowedError',
    on: true,
    ms: 12.346,
  });
  // Free text, nested objects, arrays, bad keys and NaN are dropped.
  assert.equal(sanitizeClientLogData({ msg: 'hello, my name is <b>x</b>!' }), undefined);
  assert.equal(sanitizeClientLogData({ o: { a: 1 }, a: [1], 'bad key': 1, n: NaN }), undefined);
  assert.equal(sanitizeClientLogData('x'), undefined);
  const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, i]));
  assert.equal(Object.keys(sanitizeClientLogData(many)!).length, CLIENT_LOG_MAX_KEYS);
  assert.equal((sanitizeClientLogData({ s: 'a'.repeat(500) })!.s as string).length, 60);
});

test('Part J: a batch keeps only known kinds, caps its size and clamps the clock', () => {
  const now = 1_800_000_000_000;
  const ev = parseClientLogBatch(
    {
      e: [
        { t: now - 1000, k: 'conn', d: { state: 'connected' } },
        { t: now, k: 'chat', d: { text: 'hi' } },
        { t: now - 86_400_000, k: 'net' },
        { k: 'perm', d: { dev: 'camera', state: 'denied' } },
      ],
    },
    now
  );
  assert.deepEqual(ev.map((e) => e.k), ['conn', 'net', 'perm']);
  assert.equal(ev[1].t, now); // a day off: clamped to server time
  assert.equal(ev[2].t, now);
  const big = { e: Array.from({ length: 100 }, () => ({ t: now, k: 'conn' })) };
  assert.equal(parseClientLogBatch(big, now).length, CLIENT_LOG_MAX_BATCH);
  assert.deepEqual(parseClientLogBatch(null, now), []);
  assert.deepEqual(parseClientLogBatch({ e: 'x' }, now), []);
});

test('Part J: user agent is reduced to browser major version and OS', () => {
  const a = describeUserAgent(
    'Mozilla/5.0 (Linux; Android 13; SM-A135F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.81 Mobile Safari/537.36'
  );
  assert.deepEqual(a, { browser: 'Chrome 131', os: 'Android 13', mobile: true });
  const b = describeUserAgent(
    'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
  );
  assert.equal(b.browser, 'Safari 17');
  assert.equal(b.os, 'iOS');
  assert.equal(describeUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/131.0').browser, 'Edge 131');
});

test('Part J: retention defaults to 5 days and is never "keep forever"', () => {
  assert.equal(clientLogRetentionDays({}), 5);
  assert.equal(clientLogRetentionDays({ CLIENT_LOG_RETENTION_DAYS: '3' }), 3);
  assert.equal(clientLogRetentionDays({ CLIENT_LOG_RETENTION_DAYS: '0' }), 1);
  assert.match(src('lib/retention.ts'), /pruneClientLogs\(\)/);
});

test('Part J: the endpoint takes identity from the session, never the body', () => {
  const r = src('app/api/rooms/[code]/client-log/route.ts');
  assert.match(r, /resolveRoomAccess\(room/);
  assert.match(r, /who = access\.teacher\.id/);
  assert.match(r, /who = p\.studentId \?\? `p:\$\{p\.id\}`/);
  assert.match(r, /overRateLimit\(/);
  assert.doesNotMatch(r, /body\.(who|role|name)/);
});

test('Part J: the class page logs connection, media intent vs outcome and retries', () => {
  const room = src('components/classroom/ClassroomRoom.tsx');
  assert.match(room, /<ClientTelemetry \/>/);
  assert.match(room, /startClientLog\(code, role\)/);
  assert.match(room, /clog\('retry'/);
  assert.match(room, /clog\('connfail'/);
  assert.match(room, /clog\('cantconnect'/);
  const tel = src('components/classroom/ClientTelemetry.tsx');
  for (const ev of ['ConnectionStateChanged', 'Disconnected', 'ConnectionQualityChanged', 'MediaDevicesError']) {
    assert.match(tel, new RegExp(`RoomEvent\\.${ev}`));
  }
  assert.match(tel, /RoomEvent\.LocalTrackPublished/);
  assert.match(room, /clog\('media', \{ phase: 'want'/);
  assert.match(src('components/classroom/SelectivePublisher.tsx'), /phase: 'fail', dev: 'cam'/);
  assert.match(tel, /getICEConnectionState/);
});

import { describeClientLog, isClientLogProblem } from '../src/lib/clientLogLogic';
import { allowed, pageAccess, visibleSettingsItems } from '../src/lib/adminSections';

test('Part J2: problems are flagged, normal events are not', () => {
  assert.equal(isClientLogProblem('connfail', { err: 'ConnectionError' }), true);
  assert.equal(isClientLogProblem('perm', { dev: 'camera', state: 'denied' }), true);
  assert.equal(isClientLogProblem('perm', { dev: 'camera', state: 'granted' }), false);
  assert.equal(isClientLogProblem('media', { phase: 'fail', dev: 'cam' }), true);
  assert.equal(isClientLogProblem('media', { phase: 'got', dev: 'camera' }), false);
  assert.equal(isClientLogProblem('disc', { reason: 'CLIENT_INITIATED' }), false);
  assert.equal(isClientLogProblem('disc', { reason: 'SIGNAL_CLOSE' }), true);
  assert.equal(isClientLogProblem('quality', { q: 'poor' }), true);
  assert.equal(isClientLogProblem('netlevel', { from: 0, to: 1 }), true);
  assert.equal(isClientLogProblem('netlevel', { from: 2, to: 1 }), false);
});

test('Part J2: every kind reads as a plain sentence', () => {
  assert.equal(describeClientLog('perm', { dev: 'microphone', state: 'denied' }), 'Microphone permission: denied');
  assert.equal(describeClientLog('media', { phase: 'want', mic: true, cam: false }), 'Asked for mic on, camera off');
  assert.equal(describeClientLog('media', { phase: 'got', dev: 'camera', how: 'publish' }), 'camera started');
  assert.equal(describeClientLog('media', { phase: 'fail', dev: 'cam', step: 'open', err: 'NotReadableError' }), 'cam failed at open: NotReadableError');
  assert.match(describeClientLog('connfail', { err: 'ConnectionError', n: 3 }), /3 in a row/);
  assert.match(describeClientLog('cantconnect', { n: 5 }), /after 5 failed connects/);
});

test('Part J2: connection logs are for full (system) administrators only', () => {
  const allPrivs = { manageTeachers: true, schedule: true, monitorLive: true, viewReports: true, manageSchool: true, speakInClass: true };
  assert.ok(visibleSettingsItems(allPrivs as never, 'SYSTEM').some((i) => i.href === '/admin/system/connection-logs'));
  assert.ok(!visibleSettingsItems(allPrivs as never, 'SUB').some((i) => i.href === '/admin/system/connection-logs'));
  assert.equal(allowed('SYSTEM', allPrivs as never, 'SUB'), false);
  assert.deepEqual(pageAccess('/admin/system/connection-logs', allPrivs as never, 'SUB'), { ok: false, needs: 'System administrator' });
  assert.deepEqual(pageAccess('/admin/system/connection-logs', {} as never, 'SYSTEM'), { ok: true });
  assert.match(src('app/api/admin/client-logs/route.ts'), /requireAdminApi\('SYSTEM'\)/);
  // Students are labelled by school ID, never by name.
  const q = src('lib/clientLogQuery.ts');
  assert.match(q, /label: `Student \$\{s\.externalId\}`/);
  assert.doesNotMatch(q, /student\.findMany\(\{[^}]*select: \{[^}]*name: true/);
});
