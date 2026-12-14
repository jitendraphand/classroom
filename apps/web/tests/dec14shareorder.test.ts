import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The share toolbar (Document PiP) opens after the picker by default, so Chrome
// can bring the shared tab forward (trial 14 Dec). ?shareOrder=before keeps the old order.
function withWindow(search: string, fn: () => void) {
  const store = new Map<string, string>();
  const g = globalThis as unknown as { window?: unknown };
  const prev = g.window;
  g.window = {
    location: { search },
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
  };
  try {
    fn();
  } finally {
    g.window = prev;
  }
}

test('share toolbar opens after the picker by default', async () => {
  const { shareOrderAfter } = await import('../src/lib/shareDebug');
  withWindow('', () => assert.equal(shareOrderAfter(), true));
  withWindow('?shareOrder=after', () => assert.equal(shareOrderAfter(), true));
  withWindow('?shareOrder=before', () => assert.equal(shareOrderAfter(), false));
});

test('the toolbar is always requested after the picker, also after a slow pick (no activation guard)', () => {
  const src = fs.readFileSync(new URL('../src/components/classroom/ClassroomRoom.tsx', import.meta.url), 'utf8');
  const start = src.indexOf('const controlsPromise =');
  const block = src.slice(start, src.indexOf('let stream: MediaStream;', start));
  assert.match(block, /streamPromise\.then\(\(\) => \{\s*shareLog\('opening toolbar after the picker'\);\s*return beginShareControls\(\);/);
  assert.doesNotMatch(block, /activation expired|return null;/);
});
