import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { attentionText, badgeBitmap, dueReminders, otherDisplay, REMINDER_MINUTES } from '../src/shared/desktopExtras';

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const d = (id: number, w: number, h: number, x = 0) => ({ id, workArea: { x, y: 0, width: w, height: h } });

test('second monitor: the largest monitor that is not shared; none with one monitor', () => {
  const displays = [d(1, 1920, 1040), d(2, 1280, 984, 1920), d(3, 2560, 1400, 3200)];
  assert.equal(otherDisplay(displays, '1')?.id, 3);
  assert.equal(otherDisplay(displays, '3')?.id, 1);
  assert.equal(otherDisplay([d(1, 1920, 1040)], '1'), null);
  assert.equal(otherDisplay(displays, null), null);
  assert.equal(otherDisplay(displays, '9'), null, 'unknown shared monitor: do not move');
  const main = src('main/main.ts');
  assert.match(main, /otherDisplay\(screen\.getAllDisplays\(\), snapshotDisplayId\)/);
  assert.match(main, /function returnFromShare\(\)/);
});

test('taskbar: red dot badge with a white ring, and the attention text', () => {
  const px = badgeBitmap(16);
  assert.equal(px.length, 16 * 16 * 4);
  const at = (x: number, y: number) => Array.from(px.subarray((y * 16 + x) * 4, (y * 16 + x) * 4 + 4));
  assert.deepEqual(at(8, 8), [38, 38, 220, 255], 'centre is red (BGRA)');
  assert.equal(at(0, 0)[3], 0, 'corner is transparent');
  assert.equal(attentionText({ hands: 2, unread: 1, focusAlerts: 0 }), '2 raised hands, 1 new message');
  assert.equal(attentionText({ hands: 0, unread: 0, focusAlerts: 0 }), '');
  const main = src('main/main.ts');
  assert.match(main, /mainWindow\.flashFrame\(true\)/);
  assert.match(main, /setOverlayIcon\(badgeImage, text\)/);
  assert.match(main, /mainWindow\.on\('focus', \(\) => clearTaskbarBadge\(\)\)/);
});

test('keep awake while a class is open; start with Windows, minimised', () => {
  const main = src('main/main.ts');
  assert.match(main, /powerSaveBlocker\.start\('prevent-display-sleep'\)/);
  assert.match(main, /keepAwake\(classActive\)/);
  assert.match(main, /app\.setLoginItemSettings\(\{ openAtLogin: set, path: exe, args: \['--hidden'\] \}\)/);
  assert.match(main, /PORTABLE_EXECUTABLE_FILE/);
  assert.match(main, /process\.argv\.includes\('--hidden'\)/);
  assert.match(src('renderer/engine.ts'), /Start with Windows/);
});

test('class reminder: my classes within 5 minutes, once each', () => {
  const now = Date.parse('2026-11-30T09:00:00Z');
  const c = (key: string, minutes: number, over: Record<string, unknown> = {}) => ({ key, mine: true, live: false, scheduledStart: new Date(now + minutes * 60_000).toISOString(), ...over });
  const list = [c('a', 3), c('b', REMINDER_MINUTES + 1), c('c', -1), c('d', 2, { mine: false }), c('e', 4, { live: true }), c('f', 1, { scheduledStart: null })];
  assert.deepEqual(dueReminders(list, now, new Set()).map((x) => x.key), ['a']);
  assert.deepEqual(dueReminders(list, now, new Set(['a'])), []);
});
