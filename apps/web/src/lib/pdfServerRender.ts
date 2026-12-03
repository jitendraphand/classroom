/**
 * Server-side PDF → page images (Dec 3, #108): the fallback for devices whose
 * browser cannot run pdf.js (older iPads). Uses poppler's pdftoppm/pdfinfo
 * (Docker image: poppler-utils) with a time limit, in a private temp folder
 * that is always removed. Only pictures come out; nothing in the PDF runs.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const SERVER_PDF_MAX_PAGES = 40;
export const SERVER_PDF_WIDTH = 1600;
const TIME_LIMIT_MS = 90_000;

export class PdfRenderUnavailable extends Error {}

function run(cmd: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, maxBuffer: 1024 * 1024, killSignal: 'SIGKILL' }, (err, stdout) => {
      if (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') reject(new PdfRenderUnavailable(`${cmd} is not installed`));
        else reject(err);
        return;
      }
      resolve(String(stdout));
    });
  });
}

/** True for bytes that start like a PDF. */
export function looksLikePdf(bytes: Uint8Array): boolean {
  const head = new TextDecoder().decode(bytes.subarray(0, 1024));
  return head.includes('%PDF-');
}

/** Width and height of a baseline/progressive JPEG (SOF marker), or null. */
export function jpegSize(b: Uint8Array): { w: number; h: number } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1]!;
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { h: (b[i + 5]! << 8) | b[i + 6]!, w: (b[i + 7]! << 8) | b[i + 8]! };
    }
    i += 2 + len;
  }
  return null;
}

export type ServerPdfPage = { bytes: Uint8Array; w: number; h: number };

/** Render up to SERVER_PDF_MAX_PAGES pages as JPEGs; returns them and the PDF's page count. */
export async function renderPdfOnServer(pdf: Uint8Array, quality = 82): Promise<{ pages: ServerPdfPage[]; total: number }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'wbpdf-'));
  try {
    const input = path.join(dir, 'in.pdf');
    await writeFile(input, pdf);
    let total = 0;
    try {
      const info = await run('pdfinfo', [input], 20_000);
      total = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1] ?? 0);
    } catch (e) {
      if (e instanceof PdfRenderUnavailable) throw e;
      throw new Error('This file could not be read as a PDF');
    }
    if (!total) throw new Error('This PDF has no pages');
    const last = Math.min(total, SERVER_PDF_MAX_PAGES);
    await run(
      'pdftoppm',
      ['-jpeg', '-jpegopt', `quality=${quality}`, '-scale-to-x', String(SERVER_PDF_WIDTH), '-scale-to-y', '-1', '-f', '1', '-l', String(last), input, path.join(dir, 'p')],
      TIME_LIMIT_MS
    );
    const files = (await readdir(dir)).filter((f) => /^p-\d+\.jpg$/.test(f)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
    const pages: ServerPdfPage[] = [];
    for (const f of files) {
      const bytes = new Uint8Array(await readFile(path.join(dir, f)));
      const size = jpegSize(bytes);
      if (size) pages.push({ bytes, ...size });
    }
    return { pages, total };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
