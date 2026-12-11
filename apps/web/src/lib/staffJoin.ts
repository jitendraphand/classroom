/**
 * /join-teacher (Dec 11): a teacher joins a staff meeting with their name,
 * campus and the meeting code. No password, by the owner's choice: anyone with
 * the code joins straight in, muted, under the student mic rules; the
 * presenter (or co-presenter) can remove anyone. Pure checks here; the route
 * is app/api/join-teacher.
 */
export const STAFF_NAME_MAX = 60;
const CODE_RE = /^[A-Z0-9]{4,10}$/;

export type StaffJoinInput = { name: string; campus: string; code: string };

/** Trimmed, single-spaced name; '' when unusable. */
export function cleanStaffName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // Letters (any script), marks, spaces and . ' - only: a name, not markup.
  const s = raw.normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, STAFF_NAME_MAX);
  return /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(s) ? s : '';
}

export function cleanMeetingCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const s = raw.replace(/[\s-]/g, '').toUpperCase();
  return CODE_RE.test(s) ? s : '';
}

export function parseStaffJoin(body: unknown): { ok: true; value: StaffJoinInput } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const name = cleanStaffName(b.name);
  if (!name) return { ok: false, error: 'Type your name (letters only).' };
  const campus = typeof b.campus === 'string' ? b.campus.trim().toUpperCase().slice(0, 40) : '';
  if (!campus) return { ok: false, error: 'Select your campus.' };
  const code = cleanMeetingCode(b.code);
  if (!code) return { ok: false, error: 'Type the meeting code.' };
  return { ok: true, value: { name, campus, code } };
}

/** What everyone sees on the tile and in the roster: "Name · Campus". */
export function staffDisplayName(name: string, campusLabel: string): string {
  return campusLabel ? `${name} · ${campusLabel}` : name;
}
