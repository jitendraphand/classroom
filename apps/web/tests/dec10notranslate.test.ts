import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

// Dec 9: Android Chrome translate caused "removeChild" NotFoundError crashes on the class page.
test('class page is never translated', () => {
  const layout = read('src/app/classroom/[code]/layout.tsx');
  assert.match(layout, /google: 'notranslate'/);
  assert.match(layout, /translate="no"/);
  assert.match(layout, /<NoTranslate \/>/);
  const nt = read('src/components/classroom/NoTranslate.tsx');
  assert.match(nt, /setAttribute\('translate', 'no'\)/);
  assert.match(nt, /classList\.add\('notranslate'\)/);
});
