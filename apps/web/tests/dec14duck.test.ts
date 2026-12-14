import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DUCK_GAIN, DUCK_IDLE, TALK_HOLD_MS, duckStep, type DuckState } from '../src/lib/micDuck';

const run = (st: DuckState, steps: Array<[number, number]>, t0 = 0) => {
  let s = st;
  steps.forEach(([sys, mic], i) => (s = duckStep(s, sys, mic, t0 + i * 50)));
  return s;
};

test('duck (Dec 14): with headphones the mic stays at its floor, so a soft voice is never turned down', () => {
  let st = run(DUCK_IDLE, Array.from({ length: 40 }, () => [-70, -66] as [number, number])); // floor learnt, no video
  const steps: Array<[number, number]> = [];
  for (let i = 0; i < 200; i++) steps.push([-18, i % 10 < 6 ? -36 : -65]); // video loud; teacher talks softly with pauses
  st = run(st, steps, 2000);
  assert.equal(st.everDucked, false);
  assert.equal(st.gain, 1);
});

test('duck (Dec 14): speaker bleed is turned down by 10 dB, a voice above the bleed passes at once', () => {
  let st = run(DUCK_IDLE, Array.from({ length: 40 }, () => [-70, -64] as [number, number]));
  st = run(st, Array.from({ length: 20 }, () => [-20, -42] as [number, number]), 2000); // quiet speakers: bleed at -42
  assert.equal(st.gain, DUCK_GAIN);
  assert.ok(Math.abs(20 * Math.log10(DUCK_GAIN) + 10) < 0.1);
  // A soft voice at -30 dBFS: under the old fixed -24 dBFS test it was ducked.
  st = duckStep(st, -20, -30, 3100);
  assert.equal(st.gain, 1);
  // Word ending: still open within the talk hold, closed after it.
  st = duckStep(st, -20, -42, 3150);
  assert.equal(st.gain, 1);
  st = duckStep(st, -20, -42, 3100 + TALK_HOLD_MS + 10);
  assert.equal(st.gain, DUCK_GAIN);
});

test('duck (Dec 14): the duck runs inside the voice chain, so noise removal stays on', () => {
  const vp = readFileSync(join(__dirname, '../src/lib/audio/voiceProcessor.ts'), 'utf8');
  assert.match(vp, /setDuckGain\(g: number\)/);
  assert.match(vp, /chain\.push\(this\.duck\)/);
  const hook = readFileSync(join(__dirname, '../src/components/classroom/useMicDuck.ts'), 'utf8');
  assert.match(hook, /proc instanceof VoiceProcessor/);
  assert.match(hook, /voice\.setDuckGain\(g\)/);
});
