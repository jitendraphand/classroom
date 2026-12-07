import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DRAW_ALLOW_MS } from '../src/lib/drawLogic';
import { classroomViewSource } from './helpers/classroomSource';

const src = (p: string) => readFileSync(`src/${p}`, 'utf8');

test('annotation: the teacher turns it on per student from the roster; students cannot ask', () => {
  const room = classroomViewSource();
  assert.match(room, /testId="roster-annotate"/);
  assert.match(room, /`Let \$\{p\.displayName\} annotate the whiteboard`/);
  assert.match(room, /disabled=\{!p\.drawing && !wbOpen\}/);
  assert.match(room, /onClick=\{\(\) => void \(p\.drawing \? onRevokeDrawing\(p\.id\) : onAllowDrawing\(p\.id\)\)\}/);
  assert.match(room, /onAllowDrawing=\{\(id\) => allowDrawing\(id\)\}/);
  // The allowed student gets the annotation tools on the board.
  assert.match(room, /canAnnotate=\{myDrawState === 'drawing' && !!state\?\.me\?\.canDraw\}/);
  // No Draw / request button for students.
  const controls = src('components/classroom/Controls.tsx');
  assert.doesNotMatch(controls, /onToggleDraw|Request to draw/);
  assert.doesNotMatch(src('components/classroom/drawActions.ts'), /action: on \? 'request'/);
  // Lasts the class (until the teacher stops it or the board closes), not 3 minutes.
  assert.equal(DRAW_ALLOW_MS, 6 * 60 * 60 * 1000);
});

test('whiteboard: teachers cannot zoom (only scroll); students still can', () => {
  const board = src('lib/whiteboard/WhiteboardBoard.tsx');
  assert.doesNotMatch(board, /aria-label="Zoom in"|aria-label="Zoom out"|aria-label="Fit page"/);
  assert.match(board, /if \(!disableZoom && mode !== 'edit'\) setZp/);
  assert.match(board, /\/\/ Teacher: the wheel \(with or without Ctrl\) only scrolls the long page/);
  assert.match(board, /\/\/ Teacher: two fingers only scroll the long page \(no zoom\)\./);
});

test('permission retry asks the browser straight from the tap', () => {
  const perms = src('lib/permissions.ts');
  const i = perms.indexOf('export function requestPermissionFromTap');
  const body = perms.slice(i, perms.indexOf('\n}\n', i));
  // getUserMedia comes before anything is awaited (the tap must still count).
  assert.ok(body.indexOf('getUserMedia') > 0 && body.indexOf('getUserMedia') < body.indexOf('await'));
  assert.match(body, /afterTap: true/);
  const room = classroomViewSource();
  // Dec 7: one shared retry per device, used by both banners and by tapping a blocked button.
  assert.equal((room.match(/requestPermissionFromTap\('camera'\)/g) || []).length, 1);
  assert.equal((room.match(/requestPermissionFromTap\('microphone'\)/g) || []).length, 1);
  assert.equal((room.match(/onRetryCamera=\{retryCamera\}/g) || []).length, 2);
  assert.equal((room.match(/onRetryMic=\{retryMic\}/g) || []).length, 2);
  assert.match(room, /if \(camBlocked\) \{\s*retryCamera\(\);/);
  assert.match(room, /if \(micBlocked\) return retryMic\(\);/);
});

test('in-app browsers (school app, WhatsApp, Instagram…) get "open in Chrome/Safari", not browser settings', async () => {
  const { detectPermissionBrowser, isInAppBrowser, buildMediaIssue } = await import('../src/lib/permissions');
  const androidWebView = 'Mozilla/5.0 (Linux; Android 13; SM-T225 Build/TP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Safari/537.36';
  const iosInApp = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
  const instagram = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 Instagram 300.0';
  const chromeAndroid = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  const safariIphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const chromeIos = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1';
  for (const ua of [androidWebView, iosInApp, instagram]) assert.equal(isInAppBrowser(ua), true, ua);
  for (const ua of [chromeAndroid, safariIphone, chromeIos]) assert.equal(isInAppBrowser(ua), false, ua);
  assert.equal(detectPermissionBrowser(androidWebView), 'in-app');
  assert.equal(detectPermissionBrowser(chromeAndroid), 'chrome-android');
  const issue = buildMediaIssue({ media: 'camera', err: { name: 'NotAllowedError' }, permState: 'unknown', afterTap: true, ua: androidWebView });
  assert.match(issue.hint, /Open the class link in Chrome/);
  const none = buildMediaIssue({ media: 'microphone', hasMediaDevices: false, ua: iosInApp });
  assert.match(none.hint, /Safari/);
});
