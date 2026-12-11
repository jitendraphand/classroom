'use client';

/**
 * Admin Timetable tab (Dec 11 Part B): schedule staff meetings. The admin picks
 * an allowed presenter, date and time (school time), an optional title and the
 * campuses (all, or any mix). Until the presenter starts it the meeting can be
 * changed or cancelled; a cancelled meeting leaves the presenter's dashboard and
 * the join list at once.
 */
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { FormMessage, useFormMessage } from '@/components/admin/FormMessage';
import { api } from '@/lib/clientFetch';
import { cn } from '@/lib/cn';
import { formatHHMM, localDateOf, localMinuteOf } from '@/lib/schedule';

type Presenter = { id: string; name: string };
type Campus = { name: string; label: string };
type Meeting = {
  code: string;
  title: string;
  teacherId: string;
  presenter: string;
  scheduledAt: string;
  campuses: string[];
  status: 'scheduled' | 'running' | 'missed';
};
type Data = { timeZone: string; presenters: Presenter[]; campuses: Campus[]; meetings: Meeting[] };
type Form = { teacherId: string; date: string; time: string; title: string; campuses: string[] };

function freshForm(tz: string): Form {
  // Default: the next whole hour, school time.
  const next = new Date(Math.ceil((Date.now() + 60_000) / 3_600_000) * 3_600_000);
  return { teacherId: '', date: localDateOf(next, tz), time: formatHHMM(localMinuteOf(next, tz)), title: '', campuses: [] };
}

function whenLabel(iso: string, tz: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: tz,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const STATUS: Record<Meeting['status'], { label: string; tone: 'success' | 'neutral' | 'warning' }> = {
  scheduled: { label: 'Scheduled', tone: 'neutral' },
  running: { label: 'Running', tone: 'success' },
  missed: { label: 'Not started', tone: 'warning' },
};

export function StaffMeetingSchedule() {
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const msg = useFormMessage();
  const listMsg = useFormMessage();
  const [confirm, confirmDialog] = useConfirm();

  const load = useCallback(async () => {
    const { ok, data: d } = await api<Data>('/api/admin/staff-meetings/schedule');
    if (!ok) {
      setLoadError(d.error || 'Could not load staff meetings.');
      return;
    }
    setLoadError('');
    setData(d);
    setForm((f) => f ?? freshForm(d.timeZone));
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(t);
  }, [load]);

  if (!data || !form) {
    return (
      <Card data-testid="staff-schedule">
        <CardHeader title="Staff meetings" />
        <p className="text-sm text-slate-400">{loadError || 'Loading…'}</p>
      </Card>
    );
  }
  const tz = data.timeZone;
  const allCampuses = form.campuses.length === 0;

  function toggleCampus(name: string) {
    if (!form) return;
    setForm({ ...form, campuses: form.campuses.includes(name) ? form.campuses.filter((c) => c !== name) : [...form.campuses, name] });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form || busy) return;
    if (!form.teacherId) {
      msg.error('Choose the presenter.');
      return;
    }
    setBusy(true);
    const { ok, data: d } = await api(editing ? `/api/admin/staff-meetings/schedule/${editing}` : '/api/admin/staff-meetings/schedule', {
      method: editing ? 'PUT' : 'POST',
      body: form,
    });
    setBusy(false);
    if (!ok) {
      msg.error(d.error || 'Could not save the meeting.');
      return;
    }
    msg.ok(editing ? 'Meeting changed.' : 'Meeting scheduled. The presenter sees it on their dashboard.');
    setEditing(null);
    setForm(freshForm(tz));
    void load();
  }

  function edit(m: Meeting) {
    const at = new Date(m.scheduledAt);
    setEditing(m.code);
    setForm({ teacherId: m.teacherId, date: localDateOf(at, tz), time: formatHHMM(localMinuteOf(at, tz)), title: m.title, campuses: m.campuses });
    msg.clear();
    document.getElementById('staff-schedule')?.scrollIntoView({ behavior: 'smooth' });
  }

  async function cancel(m: Meeting) {
    const go = await confirm({
      title: `Cancel “${m.title}” on ${whenLabel(m.scheduledAt, tz)}?`,
      body: `${m.presenter} will no longer see it, and it leaves the teachers' join list.`,
      confirmLabel: 'Cancel meeting',
    });
    if (!go) return;
    const { ok, data: d } = await api(`/api/admin/staff-meetings/schedule/${m.code}`, { method: 'DELETE' });
    if (!ok) listMsg.error(d.error || 'Could not cancel the meeting.');
    else listMsg.ok('Meeting cancelled.');
    if (editing === m.code) {
      setEditing(null);
      setForm(freshForm(tz));
    }
    void load();
  }

  const campusName = (n: string) => data.campuses.find((c) => c.name === n)?.label || n;
  const campusText = (list: string[]) => (list.length ? list.map(campusName).join(', ') : 'All campuses');

  return (
    <Card id="staff-schedule" data-testid="staff-schedule">
      {confirmDialog}
      <CardHeader
        title="Staff meetings"
        subtitle={`Schedule a meeting for a teacher allowed to present. They start it from their dashboard; teachers of the chosen campuses then join from the join page. Times are school time (${tz}).`}
      />
      {data.presenters.length === 0 ? (
        <p className="text-sm text-slate-400" data-testid="staff-schedule-nobody">
          No teacher is allowed to run staff meetings yet. Allow one in the Teachers tab first.
        </p>
      ) : (
        <form onSubmit={(e) => void save(e)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="staff-schedule-form">
          <label className="block">
            <span className="label">Presenter</span>
            <select
              className="input"
              required
              data-testid="staff-schedule-presenter"
              value={form.teacherId}
              onChange={(e) => setForm({ ...form, teacherId: e.target.value })}
            >
              <option value="">Choose…</option>
              {data.presenters.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Date</span>
            <input className="input" type="date" required data-testid="staff-schedule-date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </label>
          <label className="block">
            <span className="label">Start time</span>
            <input className="input" type="time" required data-testid="staff-schedule-time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
          </label>
          <label className="block">
            <span className="label">Title (optional)</span>
            <input
              className="input"
              maxLength={80}
              placeholder="Staff meeting"
              data-testid="staff-schedule-title"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </label>
          <div className="sm:col-span-2 lg:col-span-4">
            <span className="label">Campuses</span>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Campuses" data-testid="staff-schedule-campuses">
              <label className={cn('flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm', allCampuses ? 'border-brand-400/50 bg-brand-500/15 text-white' : 'border-white/10 text-slate-300')}>
                <input type="checkbox" checked={allCampuses} onChange={() => setForm({ ...form, campuses: [] })} data-testid="staff-schedule-campus-all" />
                All campuses
              </label>
              {data.campuses.map((c) => {
                const on = form.campuses.includes(c.name);
                return (
                  <label
                    key={c.name}
                    className={cn('flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm', on ? 'border-brand-400/50 bg-brand-500/15 text-white' : 'border-white/10 text-slate-300')}
                  >
                    <input type="checkbox" checked={on} onChange={() => toggleCampus(c.name)} data-testid="staff-schedule-campus" value={c.name} />
                    {c.label}
                  </label>
                );
              })}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
            <Button type="submit" disabled={busy} data-testid="staff-schedule-save">
              {editing ? 'Save changes' : 'Schedule meeting'}
            </Button>
            {editing && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setEditing(null);
                  setForm(freshForm(tz));
                  msg.clear();
                }}
              >
                Stop editing
              </Button>
            )}
          </div>
          <div className="sm:col-span-2 lg:col-span-4">
            <FormMessage msg={msg.msg} onClose={msg.clear} testId="staff-schedule-msg" />
          </div>
        </form>
      )}

      <h3 className="mb-2 mt-6 text-sm font-semibold text-slate-200">Scheduled</h3>
      {data.meetings.length === 0 ? (
        <p className="text-sm text-slate-400" data-testid="staff-schedule-empty">
          No staff meetings scheduled.
        </p>
      ) : (
        <ul className="divide-y divide-white/5 rounded-xl border border-white/10" data-testid="staff-schedule-list">
          {data.meetings.map((m) => {
            const st = STATUS[m.status];
            const changeable = m.status !== 'running';
            return (
              <li
                key={m.code}
                className={cn('flex flex-wrap items-center gap-3 px-4 py-3', editing === m.code && 'bg-brand-500/10')}
                data-testid="staff-schedule-item"
                data-status={m.status}
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-white">
                    {m.title} <span className="font-normal text-slate-400">· {m.presenter}</span>
                  </p>
                  <p className="text-xs text-slate-400">
                    {whenLabel(m.scheduledAt, tz)} · {campusText(m.campuses)}
                  </p>
                </div>
                <Badge tone={st.tone}>{st.label}</Badge>
                {changeable ? (
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => edit(m)} data-testid="staff-schedule-edit">
                      Edit
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => void cancel(m)} data-testid="staff-schedule-cancel">
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <span className="text-xs text-slate-400">End it from the Live tab</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <FormMessage msg={listMsg.msg} onClose={listMsg.clear} testId="staff-schedule-list-msg" />
    </Card>
  );
}
