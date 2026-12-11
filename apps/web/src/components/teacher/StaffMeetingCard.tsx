'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { api } from '@/lib/clientFetch';

type Meeting = { code: string; name: string; hostUrl: string; joinUrl: string };

/**
 * Teacher dashboard: start, re-enter and end a staff meeting (Dec 11).
 * Shown only to teachers the admin allowed. Other teachers join at
 * /join-teacher with the code (or the link, which fills the code in).
 */
export function StaffMeetingCard({ onOpen }: { onOpen: (code: string) => Promise<void> }) {
  const [allowed, setAllowed] = useState(false);
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [busy, setBusy] = useState<'' | 'start' | 'end'>('');
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [copied, setCopied] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const { ok, data } = await api<{ allowed: boolean; meeting: Meeting | null }>('/api/teacher/staff-meeting', { method: 'GET' });
    if (!ok) return;
    setAllowed(data.allowed);
    setMeeting(data.meeting);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (!allowed && !meeting) return null;

  async function start() {
    setBusy('start');
    setError('');
    const { ok, data } = await api<{ meeting: Meeting }>('/api/teacher/staff-meeting', { body: {} });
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

  async function copy(what: 'link' | 'code') {
    if (!meeting) return;
    try {
      await navigator.clipboard.writeText(what === 'link' ? meeting.joinUrl : meeting.code);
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
            ? 'Running now. Teachers join with their name and campus at the link below.'
            : 'Start a meeting for teachers. They join at /join-teacher with your meeting code.'
        }
      />
      {meeting ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <p className="font-display text-2xl font-bold tracking-[0.24em] text-brand-300" data-testid="staff-meeting-code">
              {meeting.code}
            </p>
            <Button variant="secondary" size="sm" onClick={() => void copy('code')}>
              {copied === 'code' ? 'Copied!' : 'Copy code'}
            </Button>
          </div>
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
        <Button onClick={() => void start()} disabled={busy === 'start'} data-testid="staff-meeting-start">
          {busy === 'start' ? 'Starting…' : 'Start staff meeting'}
        </Button>
      )}
      {error && (
        <p className="mt-3 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm text-danger-fg" role="alert">
          {error}
        </p>
      )}
    </Card>
  );
}
