import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  RESUME_MLINE_LIMIT,
  RESUME_SDP_BYTE_LIMIT,
  measureSession,
  sessionSdpBytes,
  tooBigToResume,
} from '../src/lib/resumeGuard';
import { describeClientLog, isClientLogKind } from '../src/lib/clientLogLogic';

const tr = (n: number, local: number, remote: number) => ({
  getTransceivers: () => new Array(n).fill(0),
  getLocalDescription: () => ({ sdp: 'a'.repeat(local) }),
  getRemoteDescription: () => ({ sdp: 'b'.repeat(remote) }),
});

test('resume guard measures the real description bytes of both connections', () => {
  const e = { pcManager: { publisher: tr(3, 10_000, 4_000), subscriber: tr(100, 300_000, 700_000) } };
  assert.equal(sessionSdpBytes(e), 1_014_000);
  assert.equal(sessionSdpBytes(null), 0);
  assert.equal(
    sessionSdpBytes({
      pcManager: {
        publisher: { getLocalDescription: () => { throw new Error('closed'); }, getRemoteDescription: () => null },
      },
    }),
    0,
  );
});

test('Dec 9 case: few m-lines but big descriptions is too big to resume', () => {
  // 120 tracks (well under 200 m-lines) but 1.3 MB of descriptions.
  const e = { pcManager: { publisher: tr(4, 50_000, 20_000), subscriber: tr(116, 500_000, 730_000) } };
  const m = measureSession(e);
  assert.equal(m.mlines, 120);
  assert.equal(m.big, true);
  assert.equal(m.kb, Math.round(1_300_000 / 1024));
  // Small session stays on resume.
  assert.equal(measureSession({ pcManager: { publisher: tr(3, 5_000, 2_000), subscriber: tr(40, 100_000, 50_000) } }).big, false);
  // m-line fallback still works when bytes are unavailable.
  assert.equal(tooBigToResume(RESUME_MLINE_LIMIT, RESUME_MLINE_LIMIT, 0), true);
  // Byte limit leaves room under LiveKit's 2 MiB cap.
  assert.ok(RESUME_SDP_BYTE_LIMIT < 2 * 1024 * 1024 * 0.6);
});

test('resume telemetry kind is allowed and readable', () => {
  assert.equal(isClientLogKind('resume'), true);
  assert.match(describeClientLog('resume', { phase: 'big', mlines: 120, kb: 1270 }), /too big to resume.*120 tracks, 1270 KB/);
  assert.match(describeClientLog('resume', { phase: 'rejoin', mlines: 120, kb: 1270 }), /rejoining fresh/);
  const room = readFileSync(join(process.cwd(), 'src/components/classroom/ClassroomRoom.tsx'), 'utf8');
  assert.match(room, /measureSession\(/);
  assert.match(room, /clog\('resume', \{ phase: 'big'/);
  assert.match(room, /clog\('resume', \{ phase: 'rejoin'/);
});
