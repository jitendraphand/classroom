'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { academicYearForDate, formatAcademicYear } from '@/lib/academicYear';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CampusSelect, DivisionSelect, GradeSelect, useGradeOptions } from '@/components/admin/GradePickers';
import { api } from '@/lib/clientFetch';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/timeFormat';
import { SortHeader, useSortedRows } from '@/components/admin/SortHeader';
import type { SortValue } from '@/lib/tableSort';

type Kind = 'sessions' | 'students' | 'detail';

type SessionRow = {
  sessionId: string | null;
  date: string;
  subject: string;
  teacher: string;
  audience: string;
  type: string;
  scheduledStart: string;
  scheduledEnd: string;
  startedAt: string;
  endedAt: string;
  startDelayMin: number | null;
  status: string;
  present: number;
  late: number;
  notAdmitted: number;
  absent: number;
  knownStudents: number;
};
type StudentRow = {
  studentId: string;
  externalId: string;
  name: string;
  rollNumber: string;
  gradeDivision: string;
  classes: number;
  present: number;
  late: number;
  notAdmitted: number;
  absent: number;
  attendancePct: number | null;
  connectedMin: number;
};
type DetailRow = {
  sessionId: string;
  date: string;
  subject: string;
  audience: string;
  teacher: string;
  externalId: string;
  name: string;
  rollNumber: string;
  gradeDivision: string;
  status: string;
  statusLabel: string;
  firstJoined: string;
  admitted: string;
  left: string;
  connectedMin: number;
};

/** "CC · 7-A" → "CC" / "7-A" (campus first in every audience label). */
function audienceParts(a: string): { campus: string; grade: string } {
  const i = a.lastIndexOf(' · ');
  return i < 0 ? { campus: '', grade: a } : { campus: a.slice(0, i), grade: a.slice(i + 3) };
}

/** Sortable report columns (Dec 6, #120); default campus → date → time → grade. */
type SessionKey = 'campus' | 'date' | 'time' | 'grade' | 'class' | 'teacher' | 'actual' | 'status' | 'present' | 'late' | 'waited' | 'absent';
const SESSION_DEFAULT: SessionKey[] = ['campus', 'date', 'time', 'grade'];
function sessionValue(r: SessionRow, k: SessionKey): SortValue {
  switch (k) {
    case 'campus':
      return audienceParts(r.audience).campus;
    case 'grade':
      return audienceParts(r.audience).grade;
    case 'date':
      return r.date;
    case 'time':
      return r.scheduledStart || r.startedAt;
    case 'class':
      return `${r.subject} ${r.audience}`;
    case 'teacher':
      return r.teacher;
    case 'actual':
      return r.startedAt;
    case 'status':
      return r.status;
    case 'present':
      return r.present;
    case 'late':
      return r.late;
    case 'waited':
      return r.notAdmitted;
    case 'absent':
      return r.absent;
  }
}
type StudentKey = 'name' | 'roll' | 'grade' | 'held' | 'present' | 'late' | 'waited' | 'absent' | 'pct';
const STUDENT_DEFAULT: StudentKey[] = ['grade', 'roll', 'name'];
function studentValue(r: StudentRow, k: StudentKey): SortValue {
  switch (k) {
    case 'name':
      return r.name;
    case 'roll':
      return r.rollNumber;
    case 'grade':
      return r.gradeDivision;
    case 'held':
      return r.classes;
    case 'present':
      return r.present;
    case 'late':
      return r.late;
    case 'waited':
      return r.notAdmitted;
    case 'absent':
      return r.absent;
    case 'pct':
      return r.attendancePct;
  }
}
type DetailKey = 'campus' | 'date' | 'grade' | 'class' | 'student' | 'roll' | 'status' | 'joined' | 'admitted' | 'left' | 'connected';
const DETAIL_DEFAULT: DetailKey[] = ['campus', 'date', 'grade', 'roll', 'student'];
function detailValue(r: DetailRow, k: DetailKey): SortValue {
  switch (k) {
    case 'campus':
      return audienceParts(r.audience).campus;
    case 'grade':
      return r.gradeDivision;
    case 'date':
      return r.date;
    case 'class':
      return `${r.subject} ${r.audience}`;
    case 'student':
      return r.name;
    case 'roll':
      return r.rollNumber;
    case 'status':
      return r.statusLabel;
    case 'joined':
      return r.firstJoined;
    case 'admitted':
      return r.admitted;
    case 'left':
      return r.left;
    case 'connected':
      return r.connectedMin;
  }
}

function isoDay(offset = 0) {
  const d = new Date(Date.now() + offset * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  present: 'success',
  late: 'warning',
  not_admitted: 'neutral',
  absent: 'danger',
};

/**
 * Attendance reports (admin: all teachers; teacher: own sessions only).
 * `base` is /api/admin/reports or /api/teacher/attendance.
 */
export function ReportView({
  base,
  teachers,
  showTeacherFilter,
  initialTeacherId,
}: {
  base: string;
  teachers?: { id: string; name: string }[];
  showTeacherFilter?: boolean;
  /** Pre-select a teacher (links from Teacher performance). */
  initialTeacherId?: string;
}) {
  const [kind, setKind] = useState<Kind>('sessions');
  const [filter, setFilter] = useState({ from: isoDay(-30), to: isoDay(0), teacherId: '', campus: '', grade: '', division: '', subject: '', sessionId: '', year: academicYearForDate(isoDay(0)) });
  const [rows, setRows] = useState<unknown[] | null>(null);
  const sessionSort = useSortedRows<SessionRow, SessionKey>(kind === 'sessions' ? ((rows ?? []) as SessionRow[]) : [], sessionValue, SESSION_DEFAULT);
  const studentSort = useSortedRows<StudentRow, StudentKey>(kind === 'students' ? ((rows ?? []) as StudentRow[]) : [], studentValue, STUDENT_DEFAULT);
  const detailSort = useSortedRows<DetailRow, DetailKey>(kind === 'detail' ? ((rows ?? []) as DetailRow[]) : [], detailValue, DETAIL_DEFAULT);
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const gradeOptions = useGradeOptions();

  useEffect(() => {
    if (initialTeacherId) setFilter((f) => ({ ...f, teacherId: initialTeacherId }));
  }, [initialTeacherId]);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filter)) if (v) p.set(k, v);
    return p.toString();
  }, [filter]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const { ok, data } = await api<{ rows: unknown[]; total?: number }>(`${base}/${kind}?${qs}`);
    setLoading(false);
    if (!ok) {
      setError(data.error || 'Could not load the report');
      setRows([]);
      return;
    }
    setRows(data.rows);
    setTotal(data.total ?? null);
  }, [base, kind, qs]);

  useEffect(() => {
    void load();
  }, [load]);

  // Headline numbers for the class list: what a principal asks first.
  const summary = useMemo(() => {
    if (kind !== 'sessions' || !rows?.length) return null;
    const list = rows as SessionRow[];
    const held = list.filter((r) => r.status === 'Held');
    const sum = (k: 'present' | 'late' | 'notAdmitted' | 'absent') => held.reduce((a, r) => a + (r[k] || 0), 0);
    const attended = sum('present') + sum('late');
    const expected = attended + sum('notAdmitted') + sum('absent');
    return {
      classes: list.length,
      held: held.length,
      notHeld: list.filter((r) => r.status === 'Not held').length,
      rate: expected ? Math.round((attended / expected) * 1000) / 10 : null,
      attended,
      expected,
      late: sum('late'),
      lateStarts: held.filter((r) => (r.startDelayMin ?? 0) > 0).length,
    };
  }, [kind, rows]);

  const set = (k: keyof typeof filter) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFilter({ ...filter, [k]: e.target.value });

  return (
    <div className="space-y-5">
      <Card>
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block min-w-0">
              <span className="label">From</span>
              <input className="input w-full" type="date" value={filter.from} onChange={set('from')} />
            </label>
            <label className="block min-w-0">
              <span className="label">To</span>
              <input className="input w-full" type="date" value={filter.to} onChange={set('to')} />
            </label>
            <label className="block min-w-0">
              <span className="label">Academic year</span>
              <select className="input w-full" value={filter.year} onChange={set('year')}>
                <option value="">All years</option>
                {[new Date().getFullYear() - 1, new Date().getFullYear(), new Date().getFullYear() + 1].map((y) => {
                  const label = formatAcademicYear(y);
                  return (
                    <option key={label} value={label}>
                      {label}
                    </option>
                  );
                })}
              </select>
            </label>
            {showTeacherFilter && (
              <label className="block min-w-0">
                <span className="label">Teacher</span>
                <select className="input w-full" value={filter.teacherId} onChange={set('teacherId')}>
                  <option value="">All</option>
                  {(teachers ?? []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block min-w-0">
              <span className="label">Campus</span>
              <CampusSelect className="w-full" value={filter.campus} onChange={(c) => setFilter({ ...filter, campus: c })} options={gradeOptions} emptyLabel="Any" />
            </label>
            <label className="block min-w-0">
              <span className="label">Grade</span>
              <GradeSelect className="w-full" value={filter.grade} onChange={(g) => setFilter({ ...filter, grade: g, division: '' })} options={gradeOptions} emptyLabel="Any" />
            </label>
            <label className="block min-w-0">
              <span className="label">Division</span>
              <DivisionSelect className="w-full" grade={filter.grade} value={filter.division} onChange={(d) => setFilter({ ...filter, division: d })} options={gradeOptions} emptyLabel="Any" />
            </label>
            <label className="block min-w-0">
              <span className="label">Subject</span>
              <input className="input w-full" value={filter.subject} onChange={set('subject')} placeholder="Any" />
            </label>
          </div>
        </div>
        {filter.sessionId && (
          <p className="mt-3 text-sm text-slate-300">
            Showing one class.{' '}
            <button type="button" className="text-brand-300 hover:underline" onClick={() => setFilter({ ...filter, sessionId: '' })}>
              Show all
            </button>
          </p>
        )}
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-xl border border-white/10 p-1">
          {(
            [
              ['sessions', 'Per class'],
              ['students', 'Per student'],
              ['detail', 'Detail'],
            ] as [Kind, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
              className={cn('rounded-lg px-3 py-1.5 text-sm font-medium', kind === k ? 'bg-brand-600 text-white' : 'text-slate-400 hover:text-white')}
            >
              {label}
            </button>
          ))}
        </div>
        <a className="btn-secondary px-3 py-1.5 text-xs" href={`${base}/${kind}?${qs}&format=csv`}>
          Download CSV
        </a>
      </div>

      {error && <p className="text-sm text-danger-fg">{error}</p>}

      {summary && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Summary">
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <dt className="text-xs text-slate-400">Attendance</dt>
            <dd className="mt-1 font-display text-2xl font-semibold text-white">{summary.rate == null ? '—' : `${summary.rate}%`}</dd>
            <dd className="text-xs text-slate-400">
              {summary.attended} of {summary.expected} student-classes
            </dd>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <dt className="text-xs text-slate-400">Classes held</dt>
            <dd className="mt-1 font-display text-2xl font-semibold text-white">
              {summary.held} <span className="text-base font-normal text-slate-400">of {summary.classes}</span>
            </dd>
            {summary.notHeld > 0 && <dd className="text-xs text-red-200">{summary.notHeld} not held</dd>}
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <dt className="text-xs text-slate-400">Started late</dt>
            <dd className="mt-1 font-display text-2xl font-semibold text-white">{summary.lateStarts}</dd>
            <dd className="text-xs text-slate-400">classes began after their time</dd>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <dt className="text-xs text-slate-400">Late arrivals</dt>
            <dd className="mt-1 font-display text-2xl font-semibold text-white">{summary.late}</dd>
            <dd className="text-xs text-slate-400">students who came in late</dd>
          </div>
        </dl>
      )}

      <Card padding={false} className="relative overflow-x-auto">
        {loading && !rows ? (
          <p className="p-6 text-sm text-slate-400">Loading…</p>
        ) : !rows?.length ? (
          <p className="p-6 text-sm text-slate-400">Nothing in this range.</p>
        ) : kind === 'sessions' ? (
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="text-2xs uppercase tracking-wider text-slate-500">
              <tr className="border-b border-white/5">
                {(
                  [
                    ['date', 'Date'],
                    ['class', 'Class'],
                    ...(showTeacherFilter ? [['teacher', 'Teacher']] : []),
                    ['time', 'Scheduled'],
                    ['actual', 'Actual'],
                    ['status', 'Status'],
                    ['present', 'Present'],
                    ['late', 'Late'],
                    ['waited', 'Waited'],
                    ['absent', 'Absent'],
                  ] as [SessionKey, string][]
                ).map(([k, h]) => (
                  <SortHeader key={k} label={h} sortKey={k} sort={sessionSort.sort} onSort={sessionSort.onSort} className="px-4 py-3" />
                ))}
                <th className="px-4 py-3">
                  <span className="sr-only">Details</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {sessionSort.sorted.map((r, i) => (
                <tr key={r.sessionId ?? `n${i}`} className="align-top">
                  <td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-300">{formatDate(r.date)}</td>
                  <td className="px-4 py-2.5">
                    <p className="font-medium text-white">{r.subject}</p>
                    <p className="text-xs text-slate-400">
                      {r.audience} · {r.type}
                    </p>
                  </td>
                  {showTeacherFilter && <td className="px-4 py-2.5 text-slate-300">{r.teacher}</td>}
                  <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs">{r.scheduledStart ? `${r.scheduledStart}–${r.scheduledEnd}` : '—'}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs">
                    {r.startedAt ? `${r.startedAt}–${r.endedAt || '…'}` : '—'}
                    {r.startDelayMin != null && r.startDelayMin > 0 && <span className="ml-1 text-amber-200">(+{r.startDelayMin}m)</span>}
                  </td>
                  <td className="px-4 py-2.5">
                    <Badge tone={r.status === 'Held' ? 'success' : r.status === 'Not held' ? 'danger' : 'neutral'}>{r.status}</Badge>
                  </td>
                  <td className="px-4 py-2.5 text-emerald-200">{r.present}</td>
                  <td className="px-4 py-2.5 text-amber-200">{r.late}</td>
                  <td className="px-4 py-2.5 text-slate-300">{r.notAdmitted}</td>
                  <td className="px-4 py-2.5 text-red-200" title={`${r.knownStudents} known students`}>
                    {r.absent}
                  </td>
                  <td className="px-4 py-2.5">
                    {r.sessionId && (
                      <button
                        type="button"
                        className="inline-flex min-h-6 items-center text-xs text-brand-300 hover:underline"
                        onClick={() => {
                          setFilter({ ...filter, sessionId: r.sessionId! });
                          setKind('detail');
                        }}
                      >
                        Details
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : kind === 'students' ? (
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="text-2xs uppercase tracking-wider text-slate-500">
              <tr className="border-b border-white/5">
                {(
                  [
                    ['name', 'Student'],
                    ['roll', 'Roll'],
                    ['grade', 'Class'],
                    ['held', 'Held'],
                    ['present', 'Present'],
                    ['late', 'Late'],
                    ['waited', 'Waited'],
                    ['absent', 'Absent'],
                    ['pct', 'Attendance'],
                  ] as [StudentKey, string][]
                ).map(([k, h]) => (
                  <SortHeader key={k} label={h} sortKey={k} sort={studentSort.sort} onSort={studentSort.onSort} className="px-4 py-3" />
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {studentSort.sorted.map((r) => (
                <tr key={r.studentId}>
                  <td className="px-4 py-2.5">
                    <p className="font-medium text-white">{r.name}</p>
                    <p className="font-mono text-2xs text-slate-500">{r.externalId}</p>
                  </td>
                  <td className="px-4 py-2.5">{r.rollNumber}</td>
                  <td className="px-4 py-2.5">{r.gradeDivision}</td>
                  <td className="px-4 py-2.5">{r.classes}</td>
                  <td className="px-4 py-2.5 text-emerald-200">{r.present}</td>
                  <td className="px-4 py-2.5 text-amber-200">{r.late}</td>
                  <td className="px-4 py-2.5">{r.notAdmitted}</td>
                  <td className="px-4 py-2.5 text-red-200">{r.absent}</td>
                  <td className="px-4 py-2.5 font-semibold">{r.attendancePct == null ? '—' : `${r.attendancePct}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <>
            {total != null && total > rows.length && (
              <p className="px-4 pt-3 text-xs text-slate-400">Showing the first {rows.length} of {total} rows; download the CSV for all.</p>
            )}
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="text-2xs uppercase tracking-wider text-slate-500">
                <tr className="border-b border-white/5">
                  {(
                    [
                      ['date', 'Date'],
                      ['class', 'Class'],
                      ['student', 'Student'],
                      ['roll', 'Roll'],
                      ['status', 'Status'],
                      ['joined', 'Joined'],
                      ['admitted', 'Admitted'],
                      ['left', 'Left'],
                      ['connected', 'Connected'],
                    ] as [DetailKey, string][]
                  ).map(([k, h]) => (
                    <SortHeader key={k} label={h} sortKey={k} sort={detailSort.sort} onSort={detailSort.onSort} className="px-4 py-3" />
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {detailSort.sorted.map((r) => (
                  <tr key={`${r.sessionId}-${r.externalId}`}>
                    <td className="whitespace-nowrap px-4 py-2 text-xs">{formatDate(r.date)}</td>
                    <td className="px-4 py-2">
                      <p className="text-white">{r.subject}</p>
                      <p className="text-xs text-slate-400">{r.audience}</p>
                    </td>
                    <td className="px-4 py-2">
                      {r.name} <span className="text-xs text-slate-500">({r.gradeDivision})</span>
                    </td>
                    <td className="px-4 py-2">{r.rollNumber}</td>
                    <td className="px-4 py-2">
                      <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{r.statusLabel}</Badge>
                    </td>
                    <td className="px-4 py-2 font-mono text-xs">{r.firstJoined}</td>
                    <td className="px-4 py-2 font-mono text-xs">{r.admitted}</td>
                    <td className="px-4 py-2 font-mono text-xs">{r.left}</td>
                    <td className="px-4 py-2">{r.connectedMin} min</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </Card>
      <p className="text-xs text-slate-500">
        Absent counts only students the classroom knows (they joined once from the school app, or were imported on the
        Students page). “Waited” = arrived but never got into the class (classes before Nov 2026 had a waiting room). Late = arrived after the class start (the later
        of the scheduled and actual start) plus the grace period. <Button variant="ghost" size="sm" onClick={() => void load()}>Refresh</Button>
      </p>
    </div>
  );
}
