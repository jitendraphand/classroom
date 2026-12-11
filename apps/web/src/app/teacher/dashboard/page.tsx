'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppHeader } from '@/components/layout/AppHeader';
import { SwitchViewButton } from '@/components/layout/SwitchViewButton';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { PageLoading } from '@/components/ui/Skeleton';
import { claimTeacherTab } from '@/lib/classroomClient';
import { api } from '@/lib/clientFetch';
import { loginHref } from '@/lib/sessionClient';
import { adhocCampuses, adhocDivisions, adhocGrades, adhocProblem, type AdhocGradeChoice } from '@/lib/adhocForm';
import { TeacherInsights } from '@/components/teacher/TeacherInsights';
import { StaffMeetingCard } from '@/components/teacher/StaffMeetingCard';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { formatDate, formatTime } from '@/lib/timeFormat';
import { exitFullscreenIfActive } from '@/components/classroom/useStudentFocus';

type Me = { role: string; name?: string; email?: string; permanentCode?: string; mustChangePassword?: boolean; adminAvailable?: boolean };
type ClassItem = {
  key: string;
  date: string;
  subject: string;
  audience: string;
  startLabel: string;
  endLabel: string;
  opensAt: string;
  phase: 'upcoming' | 'open' | 'past';
  mine: boolean;
  substituteFor: string | null;
  coveredBy: string | null;
  /** Merged into another teacher's class that day (substitution merge). */
  mergedInto?: string | null;
  extra: boolean;
  note: string | null;
  canStart: boolean;
  session: { id: string; startedAt: string | null; endedAt: string | null; live: boolean } | null;
};
type TimetableMatch = { key: string; subject: string; startLabel: string; endLabel: string; audience: string };

/**
 * Asked when an extra class would cover the teacher's own timetabled class that
 * is open now (Dec 3, #90): opening the timetabled one keeps attendance and the
 * admin's late board right.
 */
function TimetableMatchDialog({
  match,
  onOpen,
  onExtra,
  onClose,
}: {
  match: TimetableMatch;
  onOpen: () => void;
  onExtra: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="confirm-dialog w-[min(92vw,28rem)] rounded-2xl border border-white/10 bg-slate-900 p-0 text-slate-100 shadow-2xl backdrop:bg-black/60"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-labelledby="tt-match-title"
      data-testid="timetable-match"
    >
      <div className="space-y-4 p-5">
        <h2 id="tt-match-title" className="font-display text-lg font-semibold text-white">
          This is your {formatTime(match.startLabel)} {match.subject} class. Open it instead?
        </h2>
        <p className="text-sm text-slate-300">
          {match.subject} · {match.audience} · {formatTime(match.startLabel)}–{formatTime(match.endLabel)}. Opening it keeps
          attendance with the timetable and you won&apos;t show as late.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="secondary" onClick={onExtra} data-testid="timetable-match-extra">
            Start extra class anyway
          </Button>
          <Button onClick={onOpen} data-testid="timetable-match-open" autoFocus>
            Open my {formatTime(match.startLabel)} class
          </Button>
        </div>
      </div>
    </dialog>
  );
}

type Schedule = {
  timezone: string;
  earlyMinutes: number;
  today: string;
  classes: ClassItem[];
  active: { id: string | null; subject: string; audience: string; adHoc: boolean; code: string } | null;
  assignments: { campus: string; grade: string; division: string; label: string }[];
  gradeChoices: AdhocGradeChoice[];
  gradesConfigured: boolean;
};

/**
 * The one class the teacher most likely wants now: live, else open to start,
 * else the next one today. Shown first, above everything else.
 */
function focusClass(today: ClassItem[]): ClassItem | null {
  const mine = today.filter((c) => c.mine);
  return (
    mine.find((c) => c.session?.live) ??
    mine.find((c) => c.phase === 'open' && !c.session?.endedAt) ??
    mine.find((c) => c.phase === 'upcoming') ??
    null
  );
}

export default function TeacherDashboard() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [lastStart, setLastStart] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [adhoc, setAdhoc] = useState({ campuses: [] as string[], grade: '', divisions: [] as string[], all: false, extra: '', subject: '' });
  const [year, setYear] = useState('');
  useDocumentTitle('Dashboard');

  useEffect(() => {
    fetch('/api/auth/act-as', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'clear' }),
    }).catch(() => {});
  }, []);

  useEffect(() => {
    api<Me>('/api/auth/me').then(({ data }) => {
      if (data.role !== 'teacher') router.replace(loginHref((data as { reason?: unknown }).reason, window.location.pathname));
      else if (data.mustChangePassword) router.replace('/account/password');
      else setMe(data);
    });
  }, [router]);

  const loadSchedule = useCallback(async () => {
    const qs = year ? `?year=${encodeURIComponent(year)}` : '';
    const { ok, data } = await api<Schedule>(`/api/teacher/schedule${qs}`);
    if (ok) setSchedule(data);
  }, [year]);

  useEffect(() => {
    if (!me) return;
    void loadSchedule();
    const t = setInterval(loadSchedule, 30_000);
    return () => clearInterval(t);
  }, [me, loadSchedule]);

  // Assigned grades only; divisions come from Grades & divisions (active entries).
  const allChoices = useMemo(() => schedule?.gradeChoices ?? [], [schedule]);
  // Grade first, then any combination of the campuses assigned for it, then
  // any combination of the divisions offered in every chosen campus (Nov 25).
  const grades = useMemo(() => adhocGrades(allChoices), [allChoices]);
  const campusChoices = useMemo(() => adhocCampuses(allChoices, adhoc.grade), [allChoices, adhoc.grade]);
  const divChoice = useMemo(() => adhocDivisions(allChoices, adhoc.grade, adhoc.campuses), [allChoices, adhoc.grade, adhoc.campuses]);
  const gradeDivs = divChoice.divisions;
  const wholeGrade = divChoice.whole;
  // Free-text extra divisions only before the admin has set up Grades & divisions.
  const freeTextExtra = wholeGrade && !schedule?.gradesConfigured;

  useEffect(() => {
    if ((!adhoc.grade || !grades.some((g) => g.grade === adhoc.grade)) && grades.length)
      setAdhoc((a) => ({ ...a, grade: grades[0]!.grade, campuses: [], divisions: [], all: false }));
  }, [grades, adhoc.grade]);
  // One campus for this grade: pick it. Several: the teacher ticks them.
  useEffect(() => {
    const valid = adhoc.campuses.filter((c) => campusChoices.some((x) => x.campus === c));
    if (valid.length !== adhoc.campuses.length) setAdhoc((a) => ({ ...a, campuses: valid }));
    else if (!valid.length && campusChoices.length === 1) setAdhoc((a) => ({ ...a, campuses: [campusChoices[0]!.campus] }));
  }, [campusChoices, adhoc.campuses]);
  // Drop divisions no longer offered in every chosen campus; tick the first by default.
  useEffect(() => {
    const keep = adhoc.divisions.filter((d) => gradeDivs.some((x) => x.name === d));
    if (keep.length !== adhoc.divisions.length) {
      setAdhoc((a) => ({ ...a, divisions: keep }));
      return;
    }
    const first = gradeDivs[0]?.name;
    if (first && !adhoc.all && adhoc.divisions.length === 0 && !adhoc.extra)
      setAdhoc((a) => (a.divisions.length || a.all ? a : { ...a, divisions: [first] }));
    if (adhoc.all && !wholeGrade) setAdhoc((a) => ({ ...a, all: false }));
    // Only when the grade / campuses (and so the divisions) change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adhoc.grade, adhoc.campuses.join(','), gradeDivs.length, wholeGrade]);
  const [adhocError, setAdhocError] = useState('');
  const [ttMatch, setTtMatch] = useState<{ match: TimetableMatch; body: Record<string, unknown> } | null>(null);

  async function go(code: string) {
    await claimTeacherTab(code);
    router.push(`/classroom/${code}`);
  }

  async function start(body: Record<string, unknown>, id: string) {
    setLastStart(id);
    setBusy(id);
    setError('');
    const { ok, data } = await api<{ code: string; timetableMatch?: TimetableMatch }>('/api/teacher/sessions/start', {
      // No camera-count choice at start (Nov 29): the video panel's 2/4/6 button sets it in class.
      body,
    });
    if (!ok && data.timetableMatch) {
      setBusy(null);
      setTtMatch({ match: data.timetableMatch, body });
      return;
    }
    if (!ok) {
      void exitFullscreenIfActive();
      setBusy(null);
      setError(data.error || 'Could not start the class');
      void loadSchedule();
      return;
    }
    await go(data.code);
  }

  function startAdhoc(e: React.FormEvent) {
    e.preventDefault();
    const extra = (freeTextExtra ? adhoc.extra : '')
      .split(/[,\s]+/)
      .map((d) => d.trim())
      .filter(Boolean);
    const divisions = [...adhoc.divisions.filter((d) => d !== '*'), ...extra];
    const problem = adhocProblem({ campuses: adhoc.campuses, grade: adhoc.grade, all: adhoc.all, divisions });
    setAdhocError(problem ?? '');
    if (problem) return;
    void start(
      {
        kind: 'adhoc',
        campus: adhoc.campuses[0],
        campuses: adhoc.campuses,
        grade: adhoc.grade,
        divisions,
        allDivisions: adhoc.all,
        subject: adhoc.subject || undefined,
        // Ask first when this is really the teacher's timetabled class (#90).
        checkTimetable: true,
      },
      'adhoc'
    );
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/');
  }

  async function copyCode() {
    if (!me?.permanentCode) return;
    await navigator.clipboard.writeText(me.permanentCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (!me) return <PageLoading label="Loading dashboard…" />;

  const today = (schedule?.classes ?? []).filter((c) => c.date === schedule?.today);
  const focus = schedule?.active ? null : focusClass(today);
  const tz = schedule?.timezone;
  const later = (schedule?.classes ?? []).filter((c) => c.date !== schedule?.today && c.mine);
  const laterByDate = later.reduce<Record<string, ClassItem[]>>((acc, c) => {
    (acc[c.date] ||= []).push(c);
    return acc;
  }, {});

  return (
    <main className="page-shell max-w-6xl">
      <AppHeader
        compact
        homeHref="/teacher/dashboard#today"
        subtitle="Teacher dashboard"
        right={
          <>
            {me.adminAvailable && <SwitchViewButton to="admin" />}
            <Link href="/teacher/attendance" className="btn-ghost px-3 py-1.5 text-xs">
              Attendance
            </Link>
            <Link href="/account/password" className="btn-ghost px-3 py-1.5 text-xs">
              Change password
            </Link>
            <Button variant="secondary" onClick={logout}>
              Log out
            </Button>
          </>
        }
      />

      <div className="mb-5">
        <h1 className="font-display text-2xl font-semibold tracking-tight">{me.name}</h1>
        <p className="text-sm text-slate-400">
          {schedule ? formatDate(schedule.today, { long: true }) : ''}
          {schedule ? ' · ' : ''}
          {me.email}
        </p>
      </div>

      {error && (
        <p className="mb-4 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm text-danger-fg" role="alert">
          {error}
        </p>
      )}

      {ttMatch && (
        <TimetableMatchDialog
          match={ttMatch.match}
          onClose={() => {
            setTtMatch(null);
            void exitFullscreenIfActive();
          }}
          onOpen={() => {
            const key = ttMatch.match.key;
            setTtMatch(null);
            void start({ kind: 'scheduled', key }, key);
          }}
          onExtra={() => {
            const body = { ...ttMatch.body, checkTimetable: false };
            setTtMatch(null);
            void start(body, 'adhoc');
          }}
        />
      )}

      {schedule?.active && (
        <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-emerald-400/25 bg-emerald-500/10 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Badge tone="success" pulse>
              Class live
            </Badge>
            <p className="mt-2 font-semibold text-white">
              {schedule.active.subject}
              {schedule.active.audience && !schedule.active.subject.includes(schedule.active.audience)
                ? ` · ${schedule.active.audience}`
                : ''}
            </p>
          </div>
          <div className="flex flex-col items-start gap-1 sm:items-end">
            <Button onClick={() => void go(schedule.active!.code)}>Rejoin live class</Button>
            <p className="text-xs text-slate-400">Open on another device? Rejoining moves the class here.</p>
          </div>
        </div>
      )}

      {focus && (
        <section
          aria-label={focus.phase === 'upcoming' ? 'Next class' : 'Class now'}
          className="mb-6 flex flex-col gap-4 rounded-2xl border border-brand-400/30 bg-brand-500/10 p-5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-brand-200">{focus.phase === 'upcoming' ? 'Next class' : 'Now'}</p>
            <p className="mt-1 font-display text-xl font-semibold text-white">
              {focus.subject} <span className="font-normal text-slate-300">· {focus.audience}</span>
            </p>
            <p className="mt-0.5 text-sm text-slate-300">
              {formatTime(focus.startLabel)}–{formatTime(focus.endLabel)}
              {focus.phase === 'upcoming' ? ` · students can join from ${formatTime(focus.opensAt, tz)}` : ''}
              {focus.substituteFor ? ` · substituting for ${focus.substituteFor}` : ''}
            </p>
          </div>
          <Button
            size="lg"
            onClick={() => void start({ kind: 'scheduled', key: focus.key }, focus.key)}
            disabled={!focus.canStart || busy === focus.key}
            className="sm:min-w-[11rem]"
          >
            {busy === focus.key ? 'Opening…' : focus.session?.live || (focus.session?.startedAt && !focus.session.endedAt) ? 'Re-enter class' : focus.canStart ? 'Start class' : `Opens at ${formatTime(focus.opensAt, tz)}`}
          </Button>
        </section>
      )}

      <Card className="mb-6 scroll-mt-4" id="today">
        <CardHeader
          title="Today"
          subtitle={schedule ? `Students can join ${schedule.earlyMinutes} min before each class. Times are school time.` : 'Loading…'}
        />
        {!schedule ? null : today.length === 0 ? (
          <p className="text-sm text-slate-400">No timetabled classes today. You can start an extra class below.</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {today.map((c) => (
              <ClassRow key={c.key} c={c} tz={tz} busy={busy === c.key} onStart={() => void start({ kind: 'scheduled', key: c.key }, c.key)} />
            ))}
          </ul>
        )}
      </Card>

      {Object.keys(laterByDate).length > 0 && (
        <Card className="mb-6">
          <CardHeader title="Coming up" subtitle="Next 6 days" />
          <div className="space-y-4">
            {Object.entries(laterByDate).map(([date, items]) => (
              <div key={date}>
                <p className="mb-1 text-2xs font-semibold uppercase tracking-wider text-slate-400">{formatDate(date, { long: true })}</p>
                <ul className="space-y-1 text-sm">
                  {items.map((c) => (
                    <li key={c.key} className="flex flex-wrap gap-x-3 text-slate-300">
                      <span className="font-mono text-brand-300">
                        {formatTime(c.startLabel)}–{formatTime(c.endLabel)}
                      </span>
                      <span className="font-medium text-white">{c.subject}</span>
                      <span>{c.audience}</span>
                      {c.substituteFor && <span className="text-amber-200">substituting for {c.substituteFor}</span>}
                      {c.extra && <span className="text-emerald-200">extra class</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Card>
      )}

      <details className="surface-panel mb-6 p-5 sm:p-6" open={!!schedule && today.length === 0}>
        <summary className="cursor-pointer select-none font-display text-lg font-semibold text-white">Start an extra class</summary>
        <p className="mb-4 mt-1 text-sm text-slate-400">
          Outside the timetable, for your assigned grades and divisions. Their students are sent here from the school app.
        </p>
        {!schedule ? null : allChoices.length === 0 ? (
          <p className="text-sm text-slate-400">No grades are assigned to you yet. Ask the school administrator.</p>
        ) : (
          <form onSubmit={startAdhoc} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <label className="block">
                <span className="label">Grade</span>
                <select
                  className="input"
                  value={adhoc.grade}
                  onChange={(e) => setAdhoc({ ...adhoc, grade: e.target.value, campuses: [], divisions: [], all: false, extra: '' })}
                  aria-label="Grade"
                >
                  {grades.map((g) => (
                    <option key={g.grade} value={g.grade}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </label>
              <fieldset className="block">
                <legend className="label">Campuses</legend>
                <div className="flex flex-wrap gap-3 pt-2" data-testid="adhoc-campuses">
                  {campusChoices.map((c) => (
                    <label key={c.campus} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={adhoc.campuses.includes(c.campus)}
                        onChange={(e) => {
                          setAdhocError('');
                          setAdhoc({
                            ...adhoc,
                            campuses: e.target.checked ? [...adhoc.campuses, c.campus] : adhoc.campuses.filter((x) => x !== c.campus),
                          });
                        }}
                      />
                      {c.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <Input
                label="Subject / title"
                name="subject"
                value={adhoc.subject}
                onChange={(e) => setAdhoc({ ...adhoc, subject: e.target.value })}
                placeholder="e.g. Revision"
                maxLength={80}
              />
            </div>
            <fieldset>
              <legend className="label">Divisions</legend>
              <div className="flex flex-wrap gap-3">
                {!adhoc.campuses.length && <span className="text-sm text-slate-400">Choose a campus first.</span>}
                {gradeDivs.map((d) => (
                  <label key={d.name} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      disabled={adhoc.all}
                      checked={adhoc.divisions.includes(d.name)}
                      onChange={(e) => {
                        setAdhocError('');
                        setAdhoc({
                          ...adhoc,
                          divisions: e.target.checked ? [...adhoc.divisions, d.name] : adhoc.divisions.filter((x) => x !== d.name),
                        });
                      }}
                    />
                    {d.label}
                  </label>
                ))}
                {wholeGrade && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={adhoc.all} onChange={(e) => {
                        setAdhocError('');
                        setAdhoc({ ...adhoc, all: e.target.checked });
                      }} />
                    All divisions of {grades.find((g) => g.grade === adhoc.grade)?.label ?? `grade ${adhoc.grade}`}
                  </label>
                )}
              </div>
              {freeTextExtra && !adhoc.all && (
                <input
                  className="input mt-3 max-w-xs"
                  placeholder="Divisions, e.g. A, C"
                  value={adhoc.extra}
                  onChange={(e) => setAdhoc({ ...adhoc, extra: e.target.value })}
                  aria-label="Divisions"
                />
              )}
            </fieldset>
            {(adhocError || (busy !== 'adhoc' && error && lastStart === 'adhoc')) && (
              <p className="rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm text-danger-fg" role="alert">
                {adhocError || error}
              </p>
            )}
            <Button type="submit" disabled={busy === 'adhoc'}>
              {busy === 'adhoc' ? 'Starting…' : 'Start extra class'}
            </Button>
          </form>
        )}
      </details>

      <div className="mt-6">
        <StaffMeetingCard onOpen={go} />
      </div>

      <h2 className="mb-3 mt-10 font-display text-lg font-semibold">Your classes this year</h2>
      <TeacherInsights year={year} onYear={setYear} />

      {me.permanentCode && (
        <Card>
          <CardHeader
            title="Your permanent class code"
            subtitle="Your classroom keeps this code for every class. Students join from the school app; the code is for staff and testing."
          />
          <div className="flex flex-wrap items-center gap-3">
            <p className="font-display text-3xl font-bold tracking-[0.28em] text-brand-300">{me.permanentCode}</p>
            <Button variant="secondary" size="sm" onClick={copyCode}>
              {copied ? 'Copied!' : 'Copy code'}
            </Button>
          </div>
          <p className="mt-3 text-xs text-slate-400">
            {schedule ? `Times are school time (${schedule.timezone}). ` : ''}
            School administrators may observe live classes, listen-only, for quality and safety.
          </p>
        </Card>
      )}
    </main>
  );
}

function ClassRow({ c, tz, busy, onStart }: { c: ClassItem; tz?: string; busy: boolean; onStart: () => void }) {
  let status: React.ReactNode;
  if (!c.mine) status = <Badge tone="neutral">{c.mergedInto ? `Merged into ${c.mergedInto}` : `Covered by ${c.coveredBy}`}</Badge>;
  else if (c.session?.live) status = <Badge tone="success" pulse>Live</Badge>;
  else if (c.session?.endedAt && c.phase !== 'past') status = <Badge tone="neutral">Ended · can reopen</Badge>;
  else if (c.phase === 'open') status = <Badge tone="success">Open now</Badge>;
  else if (c.phase === 'upcoming') status = <Badge tone="sky">Opens {formatTime(c.opensAt, tz)}</Badge>;
  else status = <Badge tone="neutral">{c.session?.startedAt ? 'Held' : 'Not held'}</Badge>;

  return (
    <li className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="font-mono text-sm text-brand-300">
          {formatTime(c.startLabel)}–{formatTime(c.endLabel)}
        </p>
        <p className="font-semibold text-white">
          {c.subject} <span className="font-normal text-slate-400">· {c.audience}</span>
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
          {status}
          {c.substituteFor && <span className="text-amber-200">Substituting for {c.substituteFor}</span>}
          {c.extra && <span className="text-emerald-200">Extra class</span>}
          {c.note && <span>{c.note}</span>}
        </div>
      </div>
      {c.mine && (
        <Button onClick={onStart} disabled={!c.canStart || busy} className="sm:min-w-[9rem]">
          {busy ? 'Opening…' : c.session?.live ? 'Re-enter' : c.session?.startedAt && !c.session.endedAt ? 'Re-enter' : 'Start class'}
        </Button>
      )}
    </li>
  );
}
