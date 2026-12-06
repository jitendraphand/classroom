/**
 * Whiteboard import of Word, PowerPoint and Excel files (Dec 6, #123): pure
 * checks shared by the route and the board, unit-tested (tests/dec6p6.test.ts).
 * The conversion itself runs in the network-less office-convert container.
 */

export type OfficeExt = 'docx' | 'doc' | 'pptx' | 'xlsx';

export const OFFICE_MAX_BYTES = 40 * 1024 * 1024;
export const OFFICE_MAX_PAGES = 40;
/** What the file picker offers next to pictures and PDFs. */
export const OFFICE_ACCEPT =
  '.docx,.doc,.pptx,.xlsx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const MACRO_EXT = /\.(docm|dotm|pptm|potm|ppsm|xlsm|xltm|xlsb|xlam)$/i;

/** The extension of an Office file name we import, or null. */
export function officeExtOf(name: string): OfficeExt | null {
  const m = /\.(docx|doc|pptx|xlsx)$/i.exec(name.trim());
  return m ? (m[1]!.toLowerCase() as OfficeExt) : null;
}

export function isMacroFileName(name: string): boolean {
  return MACRO_EXT.test(name.trim());
}

function startsWith(b: Uint8Array, sig: number[]): boolean {
  return b.length >= sig.length && sig.every((v, i) => b[i] === v);
}

const ZIP = [0x50, 0x4b, 0x03, 0x04];
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function contains(b: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i + needle.length <= b.length; i++) {
    for (let j = 0; j < needle.length; j++) if (b[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}
const ascii = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));
const utf16 = (s: string) => new Uint8Array([...s].flatMap((c) => [c.charCodeAt(0), 0]));

export type OfficeCheck = { ok: true; ext: OfficeExt } | { ok: false; error: string; status: number };

/**
 * Is this a real .docx/.pptx/.xlsx (a ZIP package) or .doc (an OLE file) of
 * the kind its name says, and free of macros? Files with a VBA project are
 * refused outright (macros never run anyway: the converter disables them).
 */
export function checkOfficeFile(name: string, bytes: Uint8Array): OfficeCheck {
  if (isMacroFileName(name)) return { ok: false, status: 415, error: 'Files with macros (.docm, .pptm, .xlsm …) cannot be imported. Save it without macros first.' };
  const ext = officeExtOf(name);
  if (!ext) return { ok: false, status: 415, error: 'Only .docx, .doc, .pptx and .xlsx files can be imported here.' };
  if (bytes.length === 0) return { ok: false, status: 400, error: 'The file is empty.' };
  if (bytes.length > OFFICE_MAX_BYTES) return { ok: false, status: 413, error: 'The file is larger than 40 MB.' };
  if (ext === 'doc') {
    if (!startsWith(bytes, OLE)) return { ok: false, status: 400, error: 'This file is not a Word .doc document.' };
    if (contains(bytes, utf16('_VBA_PROJECT'))) {
      return { ok: false, status: 415, error: 'This document contains macros and cannot be imported. Save it without macros first.' };
    }
    return { ok: true, ext };
  }
  if (!startsWith(bytes, ZIP) || !contains(bytes, ascii('[Content_Types].xml'))) {
    return { ok: false, status: 400, error: `This file is not a valid .${ext} document.` };
  }
  const part = ext === 'docx' ? 'word/' : ext === 'pptx' ? 'ppt/' : 'xl/';
  if (!contains(bytes, ascii(part))) return { ok: false, status: 400, error: `This file is not a valid .${ext} document.` };
  if (contains(bytes, ascii('vbaProject.bin'))) {
    return { ok: false, status: 415, error: 'This document contains macros and cannot be imported. Save it without macros first.' };
  }
  return { ok: true, ext };
}

/** Busy line on the board while the server converts. */
export function officeBusyText(name: string): string {
  const ext = officeExtOf(name);
  const kind = ext === 'pptx' ? 'presentation' : ext === 'xlsx' ? 'spreadsheet' : 'document';
  return `Converting the ${kind} on the server…`;
}
