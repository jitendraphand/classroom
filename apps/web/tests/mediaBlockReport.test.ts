import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { browserOf, mediaBlockField, osOf, parseMediaBlockFields, sanitizeMediaBlock } from '../src/lib/mediaBlockReport';
import { buildMediaIssue } from '../src/lib/permissions';

const WEBVIEW = 'Mozilla/5.0 (Linux; Android 13; SM-A135F; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36';
const SAMSUNG = 'Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36';
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

test('device and browser labels', () => {
  assert.equal(osOf(WEBVIEW), 'Android');
  assert.equal(browserOf(WEBVIEW), 'Android app WebView');
  assert.equal(browserOf(SAMSUNG), 'Samsung Internet');
  assert.equal(osOf(WIN), 'Windows');
  assert.equal(browserOf(WIN), 'Chrome');
});

test('reports keep only short labels (no personal data)', () => {
  assert.equal(sanitizeMediaBlock({ media: 'screen' }), null);
  const r = sanitizeMediaBlock({ media: 'camera', kind: 'denied', errName: 'NotAllowedError<script>', permState: 'denied', name: 'Asha', code: 'ABC123' })!;
  assert.deepEqual(r, { media: 'camera', kind: 'denied', errName: 'NotAllowedErrorscript', permState: 'denied' });
  const f = mediaBlockField(r, WEBVIEW);
  assert.equal(f, 'camera|denied|Android app WebView|Android|NotAllowedErrorscript|denied');
  const rows = parseMediaBlockFields([{ [f]: '2' }, { [f]: '3' }]);
  assert.equal(rows[0]!.count, 5);
});

test('issues carry the error name and permission state for the report', () => {
  const i = buildMediaIssue({ media: 'microphone', err: { name: 'NotReadableError' }, permState: 'granted', ua: WIN });
  assert.equal(i.errName, 'NotReadableError');
  assert.equal(i.permState, 'granted');
  const room = readFileSync('src/components/classroom/ClassroomRoom.tsx', 'utf8');
  assert.equal((room.match(/reportMediaBlock\(issue\)/g) ?? []).length, 4);
});
