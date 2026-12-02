import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p: string) => readFileSync(`src/${p}`, 'utf8');

// Tailwind keeps a class only if its full name appears in the source. The
// roster built `roster-icon-btn-${tone}`, so every tone colour (spotlight star,
// mic states, Remove) was dropped from the production CSS (Dec 2).
test('roster tone classes are written out in full', () => {
  const roster = src('components/classroom/TeacherRoster.tsx');
  assert.doesNotMatch(roster, /className=\{[^}]*`roster-icon-btn-\$\{/);
  const css = src('app/globals.css');
  const tones = [...css.matchAll(/\.(roster-icon-btn-[a-z]+)\s*\{/g)].map((m) => m[1]!);
  assert.ok(tones.length >= 7, 'tone rules exist');
  for (const t of tones) assert.match(roster, new RegExp(`'${t}'`), `${t} written literally`);
});
