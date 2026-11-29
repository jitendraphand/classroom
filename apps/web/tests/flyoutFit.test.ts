import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fitFlyout } from '../src/lib/whiteboard/flyout';

test('whiteboard submenus stay on screen (phones): pulled up, capped, scroll inside', () => {
  // Phone landscape: a 4-option menu for a button near the bottom.
  const low = fitFlyout({ vertical: true, side: 'after', want: 340, root: { x: 0, y: 0, w: 54, h: 390 }, fly: { w: 88, h: 190 }, viewport: { w: 844, h: 390 } });
  assert.ok(low.along + 190 <= 390 - 4, `bottom ${low.along + 190}`);
  assert.equal(low.along, 390 - 4 - 190);
  // A button high up: stays level with it.
  assert.equal(fitFlyout({ vertical: true, side: 'after', want: 40, root: { x: 0, y: 0, w: 54, h: 844 }, fly: { w: 160, h: 120 }, viewport: { w: 390, h: 844 } }).along, 40);
  // Taller than the screen: capped to the screen; it scrolls inside.
  const tall = fitFlyout({ vertical: true, side: 'after', want: 100, root: { x: 0, y: 0, w: 54, h: 390 }, fly: { w: 100, h: 900 }, viewport: { w: 844, h: 390 } });
  assert.equal(tall.along, 4);
  assert.equal(tall.maxAlong, 382);
  // Width beside the bar on a narrow phone.
  const narrow = fitFlyout({ vertical: true, side: 'after', want: 0, root: { x: 0, y: 0, w: 54, h: 844 }, fly: { w: 400, h: 100 }, viewport: { w: 390, h: 844 } });
  assert.equal(narrow.maxAcross, 390 - 54 - 6 - 4);
  const bar = readFileSync('src/lib/whiteboard/FlyoutBar.tsx', 'utf8');
  assert.match(bar, /const next = fitFlyout\(\{/);
  assert.match(bar, /<div ref=\{flyRef\} role="group"/);
});
