import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p: string) => readFileSync(`src/${p}`, 'utf8');
const room = src('components/classroom/ClassroomRoom.tsx');
const hud = src('components/classroom/TeacherShareHud.tsx');
const bar = src('components/classroom/MeetingBar.tsx');

test('#95 the class tab hides its floating video panel while sharing', () => {
  assert.match(room, /setShareVideosOn\(false\)/);
});

test('#96 focus goes to the shared tab or window (not for the entire screen)', () => {
  assert.match(room, /surface !== 'browser' && surface !== 'window'\)\) return stream;/);
  assert.match(room, /controller\.setFocusBehavior\('focus-captured-surface'\)/);
  assert.match(room, /attempt\.then\(decideFocus/);
  // The toolbar window takes focus when it opens; hand it back to the class tab.
  assert.match(hud, /styleControlDocument\(win, mountIn\(win\), 'pip'\)/);
  assert.match(hud, /window\.focus\(\);[\s\S]{0,80}return styleControlDocument\(win, mountIn\(win\), 'pip'\)/);
});

test('#97 a toolbar that failed to open is opened on the next click or tab switch', () => {
  assert.match(room, /controlsMissedRef\.current = !controls/);
  assert.match(room, /addEventListener\('pointerdown', onPointer, true\)/);
  assert.match(room, /setActionHandler\('enterpictureinpicture'/);
});

test('#98 a panel click grows the toolbar window before anything else resizes it', () => {
  assert.match(hud, /if \(!panel\) growForPanel\(\);/);
  assert.match(hud, /closest\('\[data-panel-toggle\]'\)\) return;/);
  assert.equal((hud.match(/data-panel-toggle=""/g) || []).length, 3);
  assert.match(hud, /data-testid="hud-mic"/);
});

test('#99 whiteboard Stop/Pause menu: hover for mouse only, tap opens, outside tap closes', () => {
  assert.match(bar, /onPointerEnter=\{\(e\) => e\.pointerType === 'mouse' && show\(\)\}/);
  assert.match(bar, /onPointerLeave=\{\(e\) => e\.pointerType === 'mouse' && hideSoon\(\)\}/);
  assert.match(bar, /addEventListener\('pointerdown'/);
});
