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
  if (!code) return { ok: false, error: 'Choose a meeting from the list.' };
  return { ok: true, value: { name, campus, code } };
}

/** What everyone sees on the tile and in the roster: "Name · Campus". */
export function staffDisplayName(name: string, campusLabel: string): string {
  return campusLabel ? `${name} · ${campusLabel}` : name;
}

/**
 * Staff meeting campuses (Dec 11, scheduling): a meeting lists the campuses
 * whose teachers may join (canonical names); an empty list means every
 * campus. The campus is the one the teacher picks on the join form.
 */
export function meetingOpenToCampus(meetingCampuses: readonly string[], campus: string): boolean {
  return meetingCampuses.length === 0 || meetingCampuses.includes(campus);
}

/** Calendar day (YYYY-MM-DD) of `d` in time zone `tz`. */
export function dayInZone(d: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export type JoinListMeeting = {
  code: string;
  name: string;
  presenter: string;
  meetingCampuses: string[];
  scheduledAt: Date | null;
  meetingStartedAt: Date | null;
};

/**
 * The join form's list for one campus: meetings running now (Join), then
 * meetings scheduled for later today that have not started (shown with their
 * time). Running first, each group by time.
 */
export function joinListFor<T extends JoinListMeeting>(
  meetings: readonly T[],
  campus: string,
  now: Date,
  tz: string
): { running: T[]; later: T[] } {
  const mine = meetings.filter((m) => listedFor(m, campus));
  const today = dayInZone(now, tz);
  const running = mine
    .filter((m) => !!m.meetingStartedAt)
    .sort((a, b) => a.meetingStartedAt!.getTime() - b.meetingStartedAt!.getTime());
  const later = mine
    .filter((m) => !m.meetingStartedAt && !!m.scheduledAt && dayInZone(m.scheduledAt, tz) === today)
    .sort((a, b) => a.scheduledAt!.getTime() - b.scheduledAt!.getTime());
  return { running, later };
}

function listedFor(m: JoinListMeeting, campus: string) {
  return meetingOpenToCampus(m.meetingCampuses, campus);
}
