import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p: string) => readFileSync(`src/${p}`, 'utf8');

test('#92 share window opens at toolbar size and shrinks on Stop', () => {
  const hud = src('components/classroom/TeacherShareHud.tsx');
  assert.match(hud, /preferInitialWindowPlacement: true/);
  assert.match(hud, /const stopAndShrink = \(\) =>/);
  assert.match(hud, /onClick=\{stopAndShrink\}/);
  assert.match(hud, /const onPointer = \(e: Event\) => \{[\s\S]{0,200}fit\(\);/);
});

test('#86 chat and roster windows have close only', () => {
  const fp = src('components/classroom/FloatingPanel.tsx');
  assert.doesNotMatch(fp, /Minimize panel/);
  assert.match(fp, /aria-label="Close panel"/);
  assert.match(fp, /const minimized = false;/);
});

test('#91 spotlight shows on the roster, the tiles and both roster buttons', () => {
  const roster = src('components/classroom/TeacherRoster.tsx');
  assert.match(roster, /'roster-row-spot'/);
  assert.match(roster, /roster-chip roster-chip-spot/);
  assert.match(roster, /data-testid="roster-spot-clear"/);
  assert.match(roster, /fill=\{spotIds\.has\(p\.id\) \? 'currentColor' : undefined\}/);
  const tiles = src('components/classroom/TeacherPeersFloat.tsx');
  assert.match(tiles, /spotlit=\{spotlightIdentities\.includes\(identity\)\}/);
  assert.match(tiles, /'peer-tile-spot'/);
  assert.match(src('components/classroom/Controls.tsx'), /data-testid="dock-spot-count"/);
  assert.match(src('components/classroom/TeacherShareHud.tsx'), /data-testid="hud-spot-count"/);
  const css = src('app/globals.css');
  for (const c of ['roster-row-spot', 'roster-chip-spot', 'roster-spot-bar', 'peer-tile-spot', 'peer-spot-badge']) {
    assert.match(css, new RegExp(`\\.${c} \\{`), c);
  }
});

test('#84 whiteboard text box keeps focus after the opening click', () => {
  const wb = src('lib/whiteboard/WhiteboardBoard.tsx');
  assert.match(wb, /if \(t === 'text'\) \{\s*\/\/[^\n]*\n[\s\S]{0,200}e\.preventDefault\(\);/);
  assert.match(wb, /ref=\{textRef\}/);
  assert.match(wb, /performance\.now\(\) - textOpenedAt\.current < 400/);
});

test('#85 whiteboard Pause keeps the board for this class; Stop clears it', () => {
  const bar = src('components/classroom/MeetingBar.tsx');
  assert.match(bar, /function StopOrPause/);
  assert.match(bar, /onPointerEnter=\{\(e\) => e\.pointerType === 'mouse' && show\(\)\}/);
  assert.match(bar, /data-testid="wbm-pause"/);
  assert.match(bar, /data-testid="wbm-stop-confirm"/);
  const wb = src('components/classroom/Whiteboard.tsx');
  assert.match(wb, /export function forgetBoardOfOtherClass/);
  assert.match(wb, /if \(!stoppedRef\.current\) save\(\);/);
  assert.match(wb, /stoppedRef\.current = true;\s*clearSavedBoard\(code\);/);
  const room = src('components/classroom/ClassroomRoom.tsx');
  assert.match(room, /forgetBoardOfOtherClass\(code, state\.classInfo\?\.classSessionId\)/);
  assert.match(room, /onPauseWhiteboard=\{\(\) => \{[\s\S]{0,160}setWbPaused\(true\);\s*closeWhiteboard\(\);/);
  assert.match(src('components/classroom/Controls.tsx'), /Resume the paused whiteboard \(same board\)/);
});

test('#87 share brings the shared surface forward and locks the class toolbar', () => {
  const room = src('components/classroom/ClassroomRoom.tsx');
  assert.match(room, /surface !== 'browser' && surface !== 'window'\)\) return stream;/);
  assert.match(room, /controller\.setFocusBehavior\('focus-captured-surface'\)/);
  assert.match(room, /\.\.\.\(controller \? \{ controller \} : \{\}\)/);
  assert.match(room, /\{screenOn && \([\s\S]{0,700}data-testid="dock-sharing-lock"/);
});
