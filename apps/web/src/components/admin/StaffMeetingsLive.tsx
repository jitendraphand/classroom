'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { api } from '@/lib/clientFetch';

type Meeting = { code: string; presenter: string; startedAt: string; people: number };

/** Admin Live tab: staff meetings running now (Dec 11). Hidden when there are none. */
export function StaffMeetingsLive() {
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const { ok, data } = await api<{ meetings: Meeting[] }>('/api/admin/staff-meetings');
    if (ok) setMeetings(data.meetings);
  }, []);
  useEffect(() => {
    void load();
    const id = setInterval(() => document.visibilityState === 'visible' && void load(), 15_000);
    return () => clearInterval(id);
  }, [load]);

  if (!meetings.length) return null;

  async function end(code: string) {
    setError('');
    const { ok, data } = await api('/api/admin/staff-meetings', { body: { code } });
    setConfirm('');
    if (!ok) setError(data.error || 'Could not end the meeting.');
    void load();
  }

  return (
    <section aria-labelledby="staff-meetings-heading" className="mt-8 space-y-3" data-testid="admin-staff-meetings">
      <h2 id="staff-meetings-heading" className="font-display text-lg font-semibold">
        Staff meetings ({meetings.length})
      </h2>
      {error && (
        <p className="text-sm text-danger-fg" role="alert">
          {error}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {meetings.map((m) => (
          <Card key={m.code} data-testid="admin-staff-meeting">
            <p className="font-semibold text-white">Staff meeting · {m.presenter}</p>
            <p className="mt-1 text-sm text-slate-400">
              Code <span className="font-mono text-brand-300">{m.code}</span> · {m.people} joined · since{' '}
              {new Date(m.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </p>
            <div className="mt-3 flex gap-2">
              {confirm === m.code ? (
                <>
                  <Button size="sm" variant="danger" onClick={() => void end(m.code)}>
                    Yes, end for everyone
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirm('')}>
                    Cancel
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="dangerSoft" onClick={() => setConfirm(m.code)}>
                  End meeting
                </Button>
              )}
            </div>
          </Card>
        ))}
      </div>
    </section>
  );
}
