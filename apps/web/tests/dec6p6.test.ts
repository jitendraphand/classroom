import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkOfficeFile, isMacroFileName, officeBusyText, officeExtOf, OFFICE_ACCEPT, OFFICE_MAX_BYTES } from '../src/lib/officeImportLogic';
import { convertOfficeToPdf, OfficeConvertBusy, OfficeConvertUnavailable } from '../src/lib/officeConvert';
import { allowsFilePost } from '../src/lib/csrf';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const enc = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));
const zip = (...parts: string[]) => new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...enc(parts.join(' '))]);
const ole = (body = '') => new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...enc(body)]);
const utf16 = (s: string) => [...s].flatMap((c) => [c.charCodeAt(0), 0]);

test('#123: file names and the picker', () => {
  assert.equal(officeExtOf('Lesson 3.DOCX'), 'docx');
  assert.equal(officeExtOf('old.doc'), 'doc');
  assert.equal(officeExtOf('deck.pptx'), 'pptx');
  assert.equal(officeExtOf('marks.xlsx'), 'xlsx');
  assert.equal(officeExtOf('notes.pdf'), null);
  assert.equal(officeExtOf('deck.ppt'), null);
  assert.ok(isMacroFileName('a.xlsm') && isMacroFileName('b.docm') && isMacroFileName('c.pptm'));
  assert.ok(!isMacroFileName('a.xlsx'));
  for (const e of ['.docx', '.doc', '.pptx', '.xlsx']) assert.ok(OFFICE_ACCEPT.split(',').includes(e));
  assert.equal(officeBusyText('a.pptx'), 'Converting the presentation on the server…');
  assert.equal(officeBusyText('a.xlsx'), 'Converting the spreadsheet on the server…');
  assert.equal(officeBusyText('a.doc'), 'Converting the document on the server…');
});

test('#123: content must match the name; macros refused', () => {
  assert.deepEqual(checkOfficeFile('a.docx', zip('[Content_Types].xml', 'word/document.xml')), { ok: true, ext: 'docx' });
  assert.deepEqual(checkOfficeFile('a.pptx', zip('[Content_Types].xml', 'ppt/slides/slide1.xml')), { ok: true, ext: 'pptx' });
  assert.deepEqual(checkOfficeFile('a.xlsx', zip('[Content_Types].xml', 'xl/workbook.xml')), { ok: true, ext: 'xlsx' });
  assert.deepEqual(checkOfficeFile('a.doc', ole('WordDocument')), { ok: true, ext: 'doc' });
  // Wrong inside for the name.
  const bad = checkOfficeFile('a.pptx', zip('[Content_Types].xml', 'word/document.xml'));
  assert.ok(!bad.ok && bad.status === 400);
  const notZip = checkOfficeFile('a.docx', enc('hello'));
  assert.ok(!notZip.ok && notZip.status === 400);
  const notOle = checkOfficeFile('a.doc', zip('[Content_Types].xml', 'word/'));
  assert.ok(!notOle.ok && notOle.status === 400);
  // Macros.
  const vba = checkOfficeFile('a.docx', zip('[Content_Types].xml', 'word/document.xml', 'word/vbaProject.bin'));
  assert.ok(!vba.ok && vba.status === 415 && /macros/.test(vba.error));
  const docVba = checkOfficeFile('a.doc', new Uint8Array([...ole(), ...utf16('_VBA_PROJECT')]));
  assert.ok(!docVba.ok && docVba.status === 415);
  // A Word document that merely mentions "Macros" in its text is fine.
  assert.ok(checkOfficeFile('a.doc', new Uint8Array([...ole(), ...utf16('Macros in Excel')])).ok);
  const xlsm = checkOfficeFile('a.xlsm', zip('[Content_Types].xml', 'xl/'));
  assert.ok(!xlsm.ok && xlsm.status === 415);
  const other = checkOfficeFile('a.exe', zip());
  assert.ok(!other.ok && other.status === 415);
  const empty = checkOfficeFile('a.docx', new Uint8Array(0));
  assert.ok(!empty.ok && empty.status === 400);
  assert.equal(OFFICE_MAX_BYTES, 40 * 1024 * 1024);
});

function withJobs<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(path.join(tmpdir(), 'officejobs-'));
  const prev = process.env.OFFICE_JOBS_DIR;
  process.env.OFFICE_JOBS_DIR = dir;
  return fn(dir).finally(() => {
    if (prev === undefined) delete process.env.OFFICE_JOBS_DIR;
    else process.env.OFFICE_JOBS_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  });
}

/** Stands in for the converter: answers each ready job once. */
function fakeConverter(dir: string, answer: (job: string) => void) {
  const t = setInterval(() => {
    for (const j of readdirSync(dir)) {
      const job = path.join(dir, j);
      if (existsSync(path.join(job, 'ready')) && !existsSync(path.join(job, 'done'))) {
        answer(job);
        writeFileSync(path.join(job, 'done'), '');
      }
    }
  }, 50);
  return () => clearInterval(t);
}

test('#123: not set up without OFFICE_JOBS_DIR', async () => {
  const prev = process.env.OFFICE_JOBS_DIR;
  delete process.env.OFFICE_JOBS_DIR;
  await assert.rejects(convertOfficeToPdf(new Uint8Array([1]), 'docx'), OfficeConvertUnavailable);
  process.env.OFFICE_JOBS_DIR = '/nonexistent/office-jobs';
  await assert.rejects(convertOfficeToPdf(new Uint8Array([1]), 'docx'), OfficeConvertUnavailable);
  if (prev === undefined) delete process.env.OFFICE_JOBS_DIR;
  else process.env.OFFICE_JOBS_DIR = prev;
});

test('#123: hand-over through the job folder; the folder is always removed', async () => {
  await withJobs(async (dir) => {
    const stop = fakeConverter(dir, (job) => {
      assert.ok(existsSync(path.join(job, 'in.pptx')));
      writeFileSync(path.join(job, 'out.pdf'), '%PDF-1.7 fake');
    });
    try {
      const pdf = await convertOfficeToPdf(enc('deck'), 'pptx');
      assert.equal(Buffer.from(pdf).toString(), '%PDF-1.7 fake');
      assert.deepEqual(readdirSync(dir), []);
    } finally {
      stop();
    }
  });
  await withJobs(async (dir) => {
    const stop = fakeConverter(dir, (job) => writeFileSync(path.join(job, 'error.txt'), 'The document took too long to convert\n'));
    try {
      await assert.rejects(convertOfficeToPdf(enc('x'), 'docx'), /took too long/);
      assert.deepEqual(readdirSync(dir), []);
    } finally {
      stop();
    }
  });
  // Converter down: give up after the wait, still clean.
  await withJobs(async (dir) => {
    await assert.rejects(convertOfficeToPdf(enc('x'), 'docx', { waitMs: 300 }), /did not answer/);
    assert.deepEqual(readdirSync(dir), []);
  });
  // Queue full: refuse at once.
  await withJobs(async (dir) => {
    for (let i = 0; i < 6; i++) mkdirSync(path.join(dir, `job-q${i}`));
    await assert.rejects(convertOfficeToPdf(enc('x'), 'docx', { waitMs: 300 }), OfficeConvertBusy);
  });
});

test('#123: route, CSRF, container isolation', () => {
  assert.ok(allowsFilePost('/api/rooms/ABC123/whiteboard/office'));
  const route = read('src/app/api/rooms/[code]/whiteboard/office/route.ts');
  assert.match(route, /getTeacherSession\(\)/);
  assert.match(route, /room\.teacherId !== teacher\.id/);
  assert.match(route, /ratelimit:wboffice:\$\{code\}`, 10, 300/);
  assert.match(route, /readBodyCapped\(req, OFFICE_MAX_BYTES\)/);
  assert.match(route, /renderPdfOnServer\(pdf\)/);
  const compose = read('../../docker-compose.yml');
  const svc = compose.slice(compose.indexOf('  office-convert:'), compose.indexOf('  caddy:'));
  assert.match(svc, /network_mode: none/);
  assert.match(svc, /read_only: true/);
  assert.match(svc, /cap_drop: \[ALL\]/);
  assert.match(svc, /no-new-privileges:true/);
  assert.match(compose, /OFFICE_JOBS_DIR: \/office-jobs/);
  const worker = read('../office-convert/convert-worker.sh');
  assert.match(worker, /timeout -k 5 "\$LIMIT_S" soffice/);
  assert.match(worker, /rm -rf "\$profile" "\$outdir"/);
  const profile = read('../office-convert/registrymodifications.xcu');
  assert.match(profile, /DisableMacrosExecution[^]*?<value>true<\/value>/);
  assert.match(profile, /MacroSecurityLevel[^]*?<value>3<\/value>/);
  const df = read('../office-convert/Dockerfile');
  assert.match(df, /USER convert/);
  assert.doesNotMatch(df, /default-jre|openjdk/);
});
