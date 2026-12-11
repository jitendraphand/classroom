'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { api } from '@/lib/clientFetch';

type Meeting = {
  code: string;
  name: string;
  hostUrl: string;
  joinUrl: string;
  campuses: string[];
  scheduledAt: string | null;
  startedAt: string | null;
};
type Campus = { name: string; label: string };

/**
 * Teacher dashboard (Dec 11): the presenter's running staff meeting (enter,
 * end), the meetings the admin scheduled for them (Start), and Start now for
 * chosen campuses. Shown only to teachers the admin allowed. Other teachers
 * join at /join-teacher: name and campus, then they pick the meeting.
 */
export function StaffMeetingCard({ onOpen }: { onOpen: (code: string) => Promise<void> }) {
  const [allowed, setAllowed] = useState(false);
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [scheduled, setScheduled] = useState<Meeting[]>([]);
  const [campuses, setCampuses] = useState<Campus[]>([]);
  // Start now: chosen campuses; empty = every campus.
  const [pick, setPick] = useState<string[]>([]);
  /** School time zone: scheduled times read the same as on the admin's screen. */
  const [timeZone, setTimeZone] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState<string>('');
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [copied, setCopied] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const { ok, data } = await api<{ allowed: boolean; meeting: Meeting | null; scheduled: Meeting[]; campuses: Campus[]; timeZone?: string }>(
      '/api/teacher/staff-meeting',
      { method: 'GET' }
    );
    if (!ok) return;
    setAllowed(data.allowed);
    setMeeting(data.meeting);
    setScheduled(data.scheduled ?? []);
    setCampuses(data.campuses ?? []);
    if (typeof data.timeZone === 'string') setTimeZone(data.timeZone);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (!allowed && !meeting) return null;

  async function start(code?: string) {
    setBusy(code ? `start:${code}` : 'start');
    setError('');
    const { ok, data } = await api<{ meeting: Meeting }>('/api/teacher/staff-meeting', { body: code ? { code } : { campuses: pick } });
    if (!ok) {
      setBusy('');
      setError(data.error || 'Could not start the staff meeting');
      return;
    }
    setMeeting(data.meeting);
    await onOpen(data.meeting.code);
  }

  async function end() {
    if (!meeting) return;
    setBusy('end');
    setError('');
    const { ok, data } = await api(`/api/rooms/${meeting.code}/end`, { body: {} });
    setBusy('');
    setConfirmEnd(false);
    if (!ok) {
      setError(data.error || 'Could not end the meeting');
      return;
    }
    setMeeting(null);
    void load();
  }

  const labelOf = (n: string) => campuses.find((c) => c.name === n)?.label || n;
  const campusText = (list: string[]) => (list.length === 0 ? 'All campuses' : list.map(labelOf).join(', '));
  const when = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString('en-IN', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

  async function copy(what: 'link') {
    if (!meeting) return;
    try {
      await navigator.clipboard.writeText(meeting.joinUrl);
      setCopied(what);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      /* clipboard blocked: the text is on screen */
    }
  }

  return (
    <Card className="mb-6" data-testid="staff-meeting-card">
      <CardHeader
        title="Staff meeting"
        subtitle={
          meeting
            ? 'Running now. Teachers open the link below, enter their name and campus, and pick this meeting.'
            : 'Start a meeting for teachers now, or start one the admin scheduled for you. Teachers join at /join-teacher.'
        }
      />
      {meeting ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-300" data-testid="staff-meeting-campuses">
            <span className="font-semibold text-white">{meeting.name}</span> · For {campusText(meeting.campuses)}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 break-all rounded-lg bg-white/5 px-3 py-1.5 text-sm text-slate-200" data-testid="staff-meeting-link">
              {meeting.joinUrl}
            </code>
            <Button variant="secondary" size="sm" onClick={() => void copy('link')}>
              {copied === 'link' ? 'Copied!' : 'Copy join link'}
            </Button>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button onClick={() => void onOpen(meeting.code)} data-testid="staff-meeting-enter">
              Enter meeting
            </Button>
            {confirmEnd ? (
              <>
                <Button variant="danger" onClick={() => void end()} disabled={busy === 'end'} data-testid="staff-meeting-end-confirm">
                  {busy === 'end' ? 'Ending…' : 'Yes, end for everyone'}
                </Button>
                <Button variant="ghost" onClick={() => setConfirmEnd(false)}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button variant="dangerSoft" onClick={() => setConfirmEnd(true)} data-testid="staff-meeting-end">
                End meeting
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <fieldset className="space-y-2" data-testid="staff-meeting-campus-pick">
            <legend className="label">Campuses for this meeting</legend>
            <div className="flex flex-wrap gap-2">
              <label className="flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-sm text-slate-200">
                <input type="checkbox" checked={pick.length === 0} onChange={() => setPick([])} />
                All campuses
              </label>
              {campuses.map((c) => (
                <label key={c.name} className="flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={pick.includes(c.name)}
                    onChange={(e) => setPick((cur) => (e.target.checked ? [...cur, c.name] : cur.filter((x) => x !== c.name)))}
                  />
                  {c.label}
                </label>
              ))}
            </div>
          </fieldset>
          <Button onClick={() => void start()} disabled={busy === 'start'} data-testid="staff-meeting-start">
            {busy === 'start' ? 'Starting…' : 'Start staff meeting now'}
          </Button>
        </div>
      )}
      {scheduled.length > 0 && (
        <div className="mt-5 border-t border-white/5 pt-4" data-testid="staff-meeting-scheduled">
          <p className="label">Scheduled for you by the admin</p>
          <ul className="space-y-2">
            {scheduled.map((m) => (
              <li key={m.code} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2" data-testid="staff-meeting-scheduled-item">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-white">{m.name}</p>
                  <p className="text-xs text-slate-400">
                    {when(m.scheduledAt)} · {campusText(m.campuses)}
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={() => void start(m.code)}
                  disabled={!!meeting || busy === `start:${m.code}`}
                  title={meeting ? 'End the running meeting first' : undefined}
                  data-testid="staff-meeting-start-scheduled"
                >
                  {busy === `start:${m.code}` ? 'Starting…' : 'Start'}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && (
        <p className="mt-3 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm text-danger-fg" role="alert">
          {error}
        </p>
      )}
    </Card>
  );
}
