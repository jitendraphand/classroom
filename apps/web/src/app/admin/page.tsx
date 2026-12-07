'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { AdminShell } from '@/components/admin/AdminShell';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { api } from '@/lib/clientFetch';
import { formatDate } from '@/lib/timeFormat';
import { countsSummary, filterCount, TODAY_FILTERS, todaySections } from '@/lib/todayBoard';

type Row = {
  key: string;
  subject: string;
  audience: string;
  teacherName: string;
  start: string;
  end: string;
  tag: 'ongoing' | 'late' | 'not_taken' | 'starts' | 'completed';
  lateMinutes?: number;
  roomCode: string | null;
  startMinute: number;
  endMinute: number;
  campuses: string[];
  grade: string;
  divisions: string;
};
type CampusOpt = { name: string; label: string };

const TAG: Record<Row['tag'], { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'brand' }> = {
  ongoing: { label: 'Live', tone: 'success' },
  late: { label: 'Late', tone: 'warning' },
  not_taken: { label: 'Not held', tone: 'danger' },
  starts: { label: 'Starts', tone: 'brand' },
  completed: { label: 'Done', tone: 'neutral' },
};

function tagLabel(r: Row): string {
  if (r.tag === 'starts') return `Starts at ${r.start}`;
  if (r.tag === 'late') return `Late · teacher not in yet (${r.lateMinutes ?? 0} min)`;
  return TAG[r.tag].label;
}

export default function AdminTodayPage() {
  return (
    <AdminShell title="Today's classes">
      <TodayBoard />
    </AdminShell>
  );
}

function TodayBoard() {
  const [year, setYear] = useState('');
  const [years, setYears] = useState<string[]>([]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [today, setToday] = useState('');
  const [error, setError] = useState('');
  const [campuses, setCampuses] = useState<CampusOpt[]>([]);
  /** Not remembered between visits; kept across the 30 s refresh (Dec 6, #118). */
  const [campus, setCampus] = useState('');
  /** Status chip (Dec 7 audit: 100 classes a day needs a quick "what needs me now" view). */
  const [status, setStatus] = useState('all');

  useEffect(() => {
    const qs = year ? `?year=${encodeURIComponent(year)}` : '';
    const load = () =>
      api<{ today: string; year: string; years: string[]; campuses?: CampusOpt[]; classes: Row[] }>(`/api/admin/today${qs}`).then(({ ok, data }) => {
        if (!ok) {
          setError(data.error || 'Could not load today');
          return;
        }
        setError('');
        setYears(data.years);
        setToday(data.today);
        setRows(data.classes);
        setCampuses(data.campuses ?? []);
        if (!year) setYear(data.year);
      });
    void load();
    // Late and live states change by the minute.
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [year]);

  const tags = TODAY_FILTERS.find((f) => f.id === status)?.tags ?? 'all';
  const board = useMemo(() => (rows ? todaySections(rows, campuses.map((c) => c.name), campus, tags) : null), [rows, campuses, campus, tags]);
  const summary = board ? countsSummary(board.total) : '';
  const labelOf = (name: string) => campuses.find((c) => c.name === name)?.label || name || 'No campus';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-medium text-white">{today ? formatDate(today, { long: true, year: true }) : 'Loading…'}</p>
          {summary && <p className="mt-0.5 text-sm text-slate-400">{summary}</p>}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-sm">
            <span className="label">Academic year</span>
            <select className="input" value={year} onChange={(e) => setYear(e.target.value)}>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="label">Campus</span>
            <select className="input" value={campus} onChange={(e) => setCampus(e.target.value)} data-testid="today-campus">
              <option value="">All campuses</option>
              {campuses.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {error && <p className="text-sm text-red-300">{error}</p>}
      {board && board.count > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show classes" data-testid="today-filters">
          {TODAY_FILTERS.map((f) => {
            const n = filterCount(board.total, f.tags);
            const on = status === f.id;
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={on}
                onClick={() => setStatus(f.id)}
                disabled={!on && n === 0}
                data-testid={`today-filter-${f.id}`}
                className={`min-h-[36px] rounded-full border px-3.5 text-sm transition disabled:opacity-40 ${on ? 'border-brand-400 bg-brand-500/20 text-white' : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'}`}
              >
                {f.label} <span className="ml-1 tabular-nums text-slate-400">{n}</span>
              </button>
            );
          })}
        </div>
      )}
      {!board ? (
        <Card>
          <p className="text-sm text-slate-400">Loading…</p>
        </Card>
      ) : board.sections.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-400">
            {status !== 'all' && board.count > 0 ? 'No classes in this view right now.' : campus ? 'Nothing is scheduled today on this campus.' : 'Nothing is scheduled today.'}
          </p>
        </Card>
      ) : (
        <>
          <p className="text-xs text-slate-500">Refreshes every 30 seconds. Late = the class should have started and the teacher is not in yet.</p>
          {board.sections.map((sec) => (
            <Card key={sec.campus} data-testid="today-section" data-campus={sec.campus}>
              <CardHeader title={labelOf(sec.campus)} subtitle={`${sec.rows.length} ${sec.rows.length === 1 ? 'class' : 'classes'}${countsSummary(sec.counts) ? ` · ${countsSummary(sec.counts)}` : ''}`} />
              <ul className="divide-y divide-white/5">
                {sec.rows.map((r) => {
                  const tag = TAG[r.tag];
                  const label = tagLabel(r);
                  return (
                    <li key={r.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2" data-testid="today-row">
                      <div>
                        <p className="font-medium text-white">
                          {r.subject} <span className="text-slate-400">· {r.audience}</span>
                        </p>
                        <p className="text-sm text-slate-400">
                          {r.teacherName} · {r.start}–{r.end}
                          {r.sharedWith.length > 0 && <span className="ml-2 text-xs text-sky-300">shared with {r.sharedWith.map(labelOf).join(', ')}</span>}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge tone={tag.tone} pulse={r.tag === 'ongoing'}>
                          {label}
                        </Badge>
                        {r.tag === 'ongoing' && r.roomCode && (
                          <Link href={`/admin/live/${r.roomCode}`} className="btn-secondary px-3 py-1.5 text-xs">
                            Monitor
                          </Link>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ))}
        </>
      )}
    </div>
  );
}
