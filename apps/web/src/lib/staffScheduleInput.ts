/**
 * Admin staff meeting scheduling (Dec 11 Part B): pure input checks, shared by
 * the API and tests. The date and time are school time (appTimeZone).
 */
import { parseHHMM, zonedTimeToUtc } from '@/lib/schedule';

export type StaffScheduleInput = { teacherId: string; scheduledAt: Date; campuses: unknown; title: string };

/** How far ahead a meeting may be scheduled. */
export const MAX_SCHEDULE_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;
/** A meeting may be set for the current minute (the form fills "now" in quickly). */
const PAST_SLACK_MS = 2 * 60 * 1000;

export function parseStaffSchedule(
  body: unknown,
  tz: string,
  now: Date = new Date()
): { ok: true; value: StaffScheduleInput } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const teacherId = typeof b.teacherId === 'string' ? b.teacherId.trim() : '';
  if (!teacherId) return { ok: false, error: 'Choose the presenter.' };
  const date = typeof b.date === 'string' ? b.date.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'Choose the date.' };
  const minute = typeof b.time === 'string' ? parseHHMM(b.time) : null;
  if (minute == null) return { ok: false, error: 'Choose the start time.' };
  const scheduledAt = zonedTimeToUtc(date, minute, tz);
  if (Number.isNaN(scheduledAt.getTime())) return { ok: false, error: 'Choose the date.' };
  if (scheduledAt.getTime() < now.getTime() - PAST_SLACK_MS) return { ok: false, error: 'This time has already passed.' };
  if (scheduledAt.getTime() > now.getTime() + MAX_SCHEDULE_AHEAD_MS) return { ok: false, error: 'Schedule within the next year.' };
  const title = typeof b.title === 'string' ? b.title.trim().slice(0, 80) : '';
  return { ok: true, value: { teacherId, scheduledAt, campuses: b.campuses, title } };
}

export type AdminMeetingStatus = 'scheduled' | 'running' | 'missed';

/** Status in the admin list: running once started; "missed" once its time passed without a start. */
export function adminMeetingStatus(m: { scheduledAt: Date | null; meetingStartedAt: Date | null }, now: Date): AdminMeetingStatus {
  if (m.meetingStartedAt) return 'running';
  if (m.scheduledAt && m.scheduledAt.getTime() < now.getTime()) return 'missed';
  return 'scheduled';
}
