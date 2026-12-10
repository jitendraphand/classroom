import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createWbSnapStore, wbSnapDelayMs, WB_SNAP_TIMEOUT_MS } from '../src/lib/wbSnapStore';

/** Manual clock: timers run only when the test advances time. */
function clock() {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimer: (fn: () => void, ms: number) => {
      timers.set(++id, { at: now + ms, fn });
      return id;
    },
    clearTimer: (t: unknown) => void timers.delete(t as number),
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
        for (let i = 0; i < 5; i++) await Promise.resolve();
      }
      now = end;
    },
    pending: () => [...timers.values()].map((t) => t.at - now).sort((a, b) => a - b),
  };
}

test('Part 5: bigger boards wait longer; failures back off 10/20/40/60 s', () => {
  assert.equal(wbSnapDelayMs(20_000, 0), 5_000);
  assert.equal(wbSnapDelayMs(150_000, 0), 10_000);
  assert.equal(wbSnapDelayMs(480_000, 0), 20_000);
  assert.deepEqual([1, 2, 3, 4, 5].map((f) => wbSnapDelayMs(20_000, f)), [10_000, 20_000, 40_000, 60_000, 60_000]);
  assert.equal(wbSnapDelayMs(480_000, 1), 20_000);
});

test('Part 5: one save at a time; changes during a save are saved once after it', async () => {
  const c = clock();
  const sends: Array<(ok: boolean) => void> = [];
  const store = createWbSnapStore({
    build: async () => ['x'.repeat(10)],
    send: () => new Promise<boolean>((res) => sends.push(res)),
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
  });
  store.changed();
  await c.advance(5_000);
  assert.equal(sends.length, 1);
  // Many changes while the first save is still uploading: no second save starts.
  for (let i = 0; i < 20; i++) store.changed();
  await c.advance(20_000);
  assert.equal(sends.length, 1);
  sends[0]!(true);
  for (let i = 0; i < 5; i++) await Promise.resolve();
  await c.advance(5_000);
  assert.equal(sends.length, 2, 'one follow-up save for everything changed meanwhile');
  sends[1]!(true);
  for (let i = 0; i < 5; i++) await Promise.resolve();
  await c.advance(60_000);
  assert.equal(sends.length, 2, 'nothing more without a change');
  store.dispose();
});

test('Part 5: failed saves retry with growing waits and reset on success', async () => {
  const c = clock();
  const at: number[] = [];
  let t = 0;
  let fail = 3;
  const store = createWbSnapStore({
    build: async () => ['x'],
    send: async () => {
      at.push(t);
      return fail-- <= 0;
    },
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
  });
  const step = async (ms: number) => {
    for (let i = 0; i < ms / 1000; i++) {
      t += 1000;
      await c.advance(1000);
    }
  };
  store.changed();
  await step(120_000);
  // 5 s, then +10 s, +20 s, +40 s (three failures, then success).
  assert.deepEqual(at, [5_000, 15_000, 35_000, 75_000]);
  assert.equal(store.state.failures, 0);
  store.dispose();
});

test('Part 5: a hung save is given up after 25 s', async () => {
  const c = clock();
  let aborted = false;
  const store = createWbSnapStore({
    build: async () => ['x'],
    send: (_p, signal) =>
      new Promise<boolean>((_res, rej) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          rej(new Error('aborted'));
        });
      }),
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
  });
  store.changed();
  await c.advance(5_000 + WB_SNAP_TIMEOUT_MS);
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.equal(aborted, true);
  assert.equal(store.state.inFlight, false);
  assert.equal(store.state.failures, 1);
  store.dispose();
});

test('Part 5: the whiteboard uses the scheduler, not a fire-and-forget timer', () => {
  const src = readFileSync(join(process.cwd(), 'src/components/classroom/Whiteboard.tsx'), 'utf8');
  assert.match(src, /createWbSnapStore\(/);
  assert.match(src, /session\.subscribe\(\(\) => store\.changed\(\)\)/);
  assert.doesNotMatch(src, /SNAP_STORE_MS/);
});
