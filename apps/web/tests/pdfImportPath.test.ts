import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allowsPdfPost, checkCsrf } from '../src/lib/csrf';
import { bodyLimitFor, bodyTooLarge } from '../src/lib/bodyLimit';

const h = (o: Record<string, string>) => ({ get: (k: string) => o[k.toLowerCase()] ?? null });

test('Dec 4: the server PDF fallback is not refused as "Content-Type must be application/json"', () => {
  const path = '/api/rooms/ABC123/whiteboard/pdf';
  assert.equal(allowsPdfPost(path), true);
  assert.equal(allowsPdfPost('/api/rooms/ABC123/whiteboard/asset'), false);
  assert.equal(allowsPdfPost('/api/rooms/ABC123/chat'), false);
  const base = { host: 'school.test', 'content-length': '5000000', 'content-type': 'application/pdf' };
  assert.deepEqual(checkCsrf({ method: 'POST', allowPdf: true, headers: h({ ...base, origin: 'https://school.test' }) }), { ok: true });
  // Same origin only, and only on that route.
  assert.equal(checkCsrf({ method: 'POST', allowPdf: true, headers: h(base) }).ok, false);
  assert.equal(checkCsrf({ method: 'POST', allowPdf: true, headers: h({ ...base, origin: 'https://evil.test' }) }).ok, false);
  assert.equal(checkCsrf({ method: 'POST', headers: h({ ...base, origin: 'https://school.test' }) }).ok, false);
  // The middleware passes the flag.
  assert.match(readFileSync('src/middleware.ts', 'utf8'), /allowPdf: allowsPdfPost\(pathname\)/);
});

test('Dec 4: PDFs up to 40 MB reach the route (app and Caddy limits)', () => {
  assert.equal(bodyTooLarge('/api/rooms/ABC123/whiteboard/pdf', String(30 * 1024 * 1024)), false);
  assert.equal(bodyTooLarge('/api/rooms/ABC123/whiteboard/pdf', String(42 * 1024 * 1024)), true);
  assert.equal(bodyLimitFor('/api/rooms/ABC123/chat'), 1024 * 1024);
  for (const f of ['../../infra/Caddyfile', '../../scripts/configure-domain-tls.sh']) {
    const c = readFileSync(f, 'utf8');
    assert.match(c, /\(chat-file\|whiteboard\/pdf\|whiteboard\/office\)/, f);
    assert.match(c, /max_size 41MB/, f);
  }
});

test('Dec 4: PDF import is browser first, browser retry, then server; worker cached by version', () => {
  const b = readFileSync('src/lib/whiteboard/WhiteboardBoard.tsx', 'utf8');
  const local = b.indexOf('renderPdfPages!(');
  const retry = b.indexOf('[undefined, 1100]');
  const server = b.indexOf('await pdfOnServer(file)');
  assert.ok(retry > 0 && local > retry && server > local, 'order');
  const imp = readFileSync('src/lib/whiteboard/pdfImport.ts', 'utf8');
  assert.match(imp, /pdf\.worker\.min\.mjs\?v=\$\{encodeURIComponent\(pdfjs\.version\)\}/);
  assert.match(readFileSync('next.config.mjs', 'utf8'), /source: '\/pdfjs\/:path\*'/);
});
