'use client';

import { useCallback, useEffect, useState } from 'react';
import { BrandLogo } from '@/components/layout/AppHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { rememberClassroomRole } from '@/lib/classroomClient';
import { STAFF_NAME_MAX } from '@/lib/staffJoin';

const STORE_NAME = 'joinTeacher.name';
const STORE_CAMPUS = 'joinTeacher.campus';
/** The list refreshes while open, so a meeting the presenter starts turns into Join. */
const REFRESH_MS = 15_000;

type ListMeeting = { id: string; name: string; presenter: string; live: boolean; scheduledAt: string | null };

/**
 * /join-teacher (Dec 11): name and campus, then the staff meetings for that
 * campus: running ones with Join, later-today ones greyed out with their
 * time. No meeting code (owner's choice).
 */
export function StaffJoinForm({ campuses, timeZone }: { campuses: { name: string; label: string }[]; timeZone: string }) {
  const [name, setName] = useState('');
  const [campus, setCampus] = useState(campuses.length === 1 ? campuses[0]!.name : '');
  const [meetings, setMeetings] = useState<ListMeeting[] | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  // Until the page is interactive a tap would do nothing useful: buttons wait for it.
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(true);
    try {
      setName((n) => n || localStorage.getItem(STORE_NAME) || '');
      const c = localStorage.getItem(STORE_CAMPUS);
      if (c && campuses.some((x) => x.name === c)) setCampus((v) => v || c);
    } catch {
      /* private mode */
    }
  }, [campuses]);

  const loadList = useCallback(async (c: string) => {
    try {
      const res = await fetch(`/api/join-teacher/meetings?campus=${encodeURIComponent(c)}`, { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as { meetings?: ListMeeting[]; error?: string };
      if (!res.ok) {
        setError(data.error || 'Could not load the meetings.');
        return;
      }
      setMeetings(data.meetings ?? []);
    } catch {
      setError('No connection. Check your internet and try again.');
    }
  }, []);

  useEffect(() => {
    if (!campus) {
      setMeetings(null);
      return;
    }
    setMeetings(null);
    setError('');
    void loadList(campus);
    const iv = window.setInterval(() => void loadList(campus), REFRESH_MS);
    return () => window.clearInterval(iv);
  }, [campus, loadList]);

  async function join(m: ListMeeting) {
    setError('');
    if (!name.trim()) {
      setError('Type your name first.');
      return;
    }
    setBusy(m.id);
    try {
      const res = await fetch('/api/join-teacher', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, campus, code: m.id }),
      });
      const data = (await res.json().catch(() => ({}))) as { redirect?: string; code?: string; error?: string };
      if (!res.ok || !data.redirect || !data.code) {
        setError(data.error || 'Could not join. Please try again.');
        setBusy('');
        void loadList(campus);
        return;
      }
      try {
        localStorage.setItem(STORE_NAME, name.trim());
        localStorage.setItem(STORE_CAMPUS, campus);
      } catch {
        /* private mode */
      }
      rememberClassroomRole(data.code, 'student');
      window.location.href = data.redirect;
    } catch {
      setError('No connection. Check your internet and try again.');
      setBusy('');
    }
  }

  const time = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat('en-IN', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : '';

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10 sm:px-6">
      <BrandLogo />
      <Card>
        <h1 className="font-display text-2xl font-semibold text-white">Join a staff meeting</h1>
        <p className="mt-1 text-sm text-slate-400">You join with your microphone muted. The presenter can let you speak.</p>
        <form className="mt-6 space-y-4" onSubmit={(e) => e.preventDefault()} noValidate data-testid="staff-join-form">
          <div>
            <label htmlFor="staff-name" className="label">
              Your name
            </label>
            <input
              id="staff-name"
              name="name"
              className="input py-3 text-base"
              placeholder="First name or full name"
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, STAFF_NAME_MAX))}
              maxLength={STAFF_NAME_MAX}
              autoComplete="name"
              autoCapitalize="words"
              autoFocus
              required
            />
          </div>
          <div>
            <label htmlFor="staff-campus" className="label">
              Campus
            </label>
            <select
              id="staff-campus"
              name="campus"
              className="input py-3 text-base"
              value={campus}
              onChange={(e) => setCampus(e.target.value)}
              required
            >
              <option value="" disabled>
                Select your campus
              </option>
              {campuses.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.label || c.name}
                </option>
              ))}
            </select>
          </div>
        </form>

        {campus && (
          <section className="mt-6" aria-label="Meetings for your campus" data-testid="staff-meeting-list">
            <h2 className="label">Meetings for your campus</h2>
            {meetings === null ? (
              <p className="text-sm text-slate-400">Loading…</p>
            ) : meetings.length === 0 ? (
              <p className="rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-slate-300" data-testid="staff-meeting-none">
                No staff meeting for your campus right now. This list updates by itself.
              </p>
            ) : (
              <ul className="space-y-2">
                {meetings.map((m) => (
                  <li
                    key={m.id}
                    className={
                      m.live
                        ? 'flex items-center gap-3 rounded-xl border border-brand-400/30 bg-brand-500/10 px-4 py-3'
                        : 'flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3 opacity-60'
                    }
                    data-testid="staff-meeting-item"
                    data-live={m.live ? '1' : '0'}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-white">{m.name}</p>
                      <p className="truncate text-xs text-slate-400">
                        {m.presenter}
                        {m.live ? ' · Running now' : ` · Starts at ${time(m.scheduledAt)}`}
                      </p>
                    </div>
                    {m.live ? (
                      <Button size="sm" onClick={() => void join(m)} disabled={!ready || !!busy} data-testid="staff-join-submit">
                        {busy === m.id ? 'Joining…' : 'Join'}
                      </Button>
                    ) : (
                      <span className="text-2xs text-slate-400">Not started</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {error && (
          <p className="mt-4 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm text-danger-fg" role="alert">
            {error}
          </p>
        )}
      </Card>
    </main>
  );
}
