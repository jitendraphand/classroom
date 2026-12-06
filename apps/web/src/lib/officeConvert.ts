/**
 * Office → PDF through the office-convert container (Dec 6, #123).
 *
 * The converter has no network; the two share only a folder
 * (OFFICE_JOBS_DIR). A job is a private sub-folder: the file goes in as
 * in.<ext>, then an empty `ready` marks it complete; the converter answers
 * with out.pdf or error.txt and an empty `done`. The folder is always removed
 * here, whatever happens.
 */
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { OfficeExt } from './officeImportLogic';

/** Waiting for the converter (its own limit is 90 s, plus a queue). */
const WAIT_MS = 150_000;
/** Jobs waiting at once (all classes); more and the teacher is asked to retry. */
const MAX_QUEUED = 6;

export class OfficeConvertUnavailable extends Error {}
export class OfficeConvertBusy extends Error {}

function jobsDir(): string | null {
  const d = process.env.OFFICE_JOBS_DIR?.trim();
  return d ? d : null;
}

async function queued(dir: string): Promise<number> {
  const names = await readdir(dir).catch(() => [] as string[]);
  let n = 0;
  for (const f of names) {
    if (!f.startsWith('job-')) continue;
    const done = await stat(path.join(dir, f, 'done')).then(() => true, () => false);
    if (!done) n++;
  }
  return n;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function convertOfficeToPdf(bytes: Uint8Array, ext: OfficeExt, opts: { waitMs?: number } = {}): Promise<Uint8Array> {
  const dir = jobsDir();
  if (!dir) throw new OfficeConvertUnavailable('Office import is not set up on this server');
  const ok = await stat(dir).then((s) => s.isDirectory(), () => false);
  if (!ok) throw new OfficeConvertUnavailable('Office import is not set up on this server');
  if ((await queued(dir)) >= MAX_QUEUED) throw new OfficeConvertBusy('Many documents are being converted. Try again in a minute.');
  const job = await mkdtemp(path.join(dir, 'job-'));
  try {
    await writeFile(path.join(job, `in.${ext}`), bytes, { mode: 0o600 });
    await writeFile(path.join(job, 'ready'), '');
    const deadline = Date.now() + (opts.waitMs ?? WAIT_MS);
    while (Date.now() < deadline) {
      await sleep(400);
      if (!(await stat(path.join(job, 'done')).then(() => true, () => false))) continue;
      const pdf = await readFile(path.join(job, 'out.pdf')).catch(() => null);
      if (pdf && pdf.length) return new Uint8Array(pdf);
      const err = (await readFile(path.join(job, 'error.txt'), 'utf8').catch(() => '')).trim();
      throw new Error(err && err.length < 120 ? err : 'This document could not be converted');
    }
    throw new Error('The converter did not answer in time. Try again.');
  } finally {
    await rm(job, { recursive: true, force: true }).catch(() => undefined);
  }
}
