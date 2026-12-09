'use client';

import { useCallback, useEffect, useState } from 'react';
import { AdminShell } from '@/components/admin/AdminShell';
import { Button } from '@/components/ui/Button';
import { api } from '@/lib/clientFetch';

type Person = {
  who: string;
  role: 'TEACHER' | 'STUDENT';
  label: string;
  detail: string;
  events: number;
  problems: number;
  last: string;
  classes: string[];
};
type Line = { at: string; roomCode: string; kind: string; text: string; problem: boolean };
type Timeline = { who: string; role: string; label: string; detail: string; lines: Line[]; truncated: boolean };

const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });

/**
 * Settings → Connection logs (Part J2, full admins only). What a teacher's or
 * student's class page saw: device, network, permissions, connection,
 * mic/camera asks and results, failures. Kept 5 days. No names of students,
 * no chat or media. Open with ?q=, ?class= or ?who= (links from Live view).
 */
export default function ConnectionLogsPage() {
  const [q, setQ] = useState('');
  const [cls, setCls] = useState('');
  const [people, setPeople] = useState<Person[] | null>(null);
  const [tl, setTl] = useState<Timeline | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const search = useCallback(async (opts: { q?: string; cls?: string }) => {
    setError('');
    setTl(null);
    setBusy(true);
    const p = new URLSearchParams();
    if (opts.q) p.set('q', opts.q);
    if (opts.cls) p.set('class', opts.cls);
    const { ok, data } = await api<{ people: Person[] }>(`/api/admin/client-logs?${p}`);
    setBusy(false);
    if (ok) setPeople(data.people);
    else setError((data as { error?: string }).error || 'Could not load the logs');
  }, []);

  const open = useCallback(async (who: string, inClass?: string) => {
    setError('');
    setBusy(true);
    const p = new URLSearchParams({ who });
    if (inClass) p.set('class', inClass);
    const { ok, data } = await api<Timeline>(`/api/admin/client-logs?${p}`);
    setBusy(false);
    if (ok) setTl(data);
    else setError((data as { error?: string }).error || 'No logs for this person in the last 5 days');
  }, []);

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const who = sp.get('who');
    const c = sp.get('class') ?? '';
    const qq = sp.get('q') ?? '';
    setQ(qq);
    setCls(c);
    if (who) void open(who, c || undefined);
    else if (qq || c) void search({ q: qq, cls: c });
  }, [open, search]);

  const lines = tl ? (onlyProblems ? tl.lines.filter((l) => l.problem) : tl.lines) : [];

  return (
    <AdminShell title="Connection logs">
      <p className="text-sm text-slate-400">
        What a teacher&apos;s or student&apos;s class page saw: device and browser, network, camera and microphone permission, the connection,
        what they asked for (mic, camera) and what happened, and every failure. Kept for 5 days, then deleted. Students are shown by school ID
        only; no chat, audio or video is recorded. Only full administrators can open this page.
      </p>
      <form
        className="mt-4 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setCls('');
          void search({ q: q.trim() });
        }}
      >
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm text-slate-300">
          School ID, teacher name or email, or class code
          <input
            data-testid="clientlog-search"
            className="rounded-lg border border-white/10 bg-surface-1 px-3 py-2 text-slate-100"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={80}
          />
        </label>
        <Button type="submit" disabled={busy || !q.trim()}>
          Search
        </Button>
      </form>
      {error && <p className="mt-4 text-sm text-red-300">{error}</p>}

      {!tl && people && people.length === 0 && <p className="mt-6 text-sm text-slate-400">No logs found in the last 5 days.</p>}
      {!tl && people && people.length > 0 && (
        <div className="mt-4 overflow-x-auto rounded-2xl border border-white/10">
          <table className="w-full text-left text-sm" data-testid="clientlog-people">
            <thead className="bg-white/[0.04] text-xs uppercase tracking-wide text-slate-400">
              <tr>
                <th className="px-3 py-2">Person</th>
                <th className="px-3 py-2">Problems</th>
                <th className="px-3 py-2">Events</th>
                <th className="px-3 py-2">Classes</th>
                <th className="px-3 py-2">Last</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.who} className="border-t border-white/5">
                  <td className="px-3 py-2">
                    <button type="button" className="text-left font-medium text-brand-300 hover:underline" onClick={() => void open(p.who, cls || undefined)}>
                      {p.label}
                    </button>
                    <span className="ml-2 text-xs text-slate-500">{p.role === 'TEACHER' ? 'Teacher' : 'Student'}</span>
                    <div className="text-xs text-slate-400">{p.detail}</div>
                  </td>
                  <td className={`px-3 py-2 tabular-nums ${p.problems ? 'font-semibold text-amber-300' : 'text-slate-400'}`}>{p.problems}</td>
                  <td className="px-3 py-2 tabular-nums text-slate-300">{p.events}</td>
                  <td className="px-3 py-2 text-xs text-slate-300">{p.classes.slice(0, 4).join(', ')}{p.classes.length > 4 ? '…' : ''}</td>
                  <td className="px-3 py-2 text-xs text-slate-400">{p.last ? time(p.last) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tl && (
        <section className="mt-4" data-testid="clientlog-timeline">
          <div className="flex flex-wrap items-center gap-3">
            {people && (
              <Button variant="secondary" onClick={() => setTl(null)}>
                Back to list
              </Button>
            )}
            <div>
              <p className="font-semibold text-white">
                {tl.label} <span className="text-xs font-normal text-slate-500">{tl.role === 'TEACHER' ? 'Teacher' : 'Student'}</span>
              </p>
              <p className="text-xs text-slate-400">{tl.detail}</p>
            </div>
            <label className="ml-auto inline-flex items-center gap-2 text-sm text-slate-300">
              <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
              Problems only
            </label>
          </div>
          {tl.truncated && <p className="mt-2 text-xs text-slate-400">Showing the newest 3,000 events.</p>}
          <ol className="mt-3 divide-y divide-white/5 rounded-2xl border border-white/10 text-sm">
            {lines.map((l, i) => {
              const newClass = i === 0 || lines[i - 1]!.roomCode !== l.roomCode;
              return (
                <li key={i} className={l.problem ? 'bg-amber-500/10' : ''}>
                  {newClass && <p className="bg-white/[0.04] px-3 py-1 text-xs font-semibold text-slate-300">Class {l.roomCode}</p>}
                  <div className="flex gap-3 px-3 py-1.5">
                    <span className="w-36 shrink-0 text-xs tabular-nums text-slate-500">{time(l.at)}</span>
                    <span className={l.problem ? 'text-amber-200' : 'text-slate-200'} data-problem={l.problem ? '1' : undefined}>
                      {l.text}
                    </span>
                  </div>
                </li>
              );
            })}
            {!lines.length && <li className="px-3 py-3 text-slate-400">No problems in the last 5 days.</li>}
          </ol>
        </section>
      )}
    </AdminShell>
  );
}
