'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { EndClassDialog, requestAdminEndClass } from '@/components/admin/EndClassDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { IconUsers, IconVideo } from '@/components/ui/Icons';
import { api } from '@/lib/clientFetch';
import { emptyRoomLabel, emptyRoomView, formatElapsed, type LiveClass } from '@/lib/liveClassesLogic';
import { dropCause, teacherLinkStatus, teacherStatusLabel, type TeacherStatusView } from '@/lib/teacherLinkLogic';
import { formatTime } from '@/lib/timeFormat';
import { useSessionEnded } from '@/hooks/useSessionEnded';
import { CampusSelect, useGradeOptions } from '@/components/admin/GradePickers';
import { normalizeCampus } from '@/lib/grades';
import { SortButtons, useSortedRows } from '@/components/admin/SortHeader';

/** Card order (Dec 6, #120): campus → start → grade by default; the sort buttons change it. */
type LiveKey = 'campus' | 'started' | 'grade' | 'teacher' | 'students';
const LIVE_DEFAULT_SORT: LiveKey[] = ['campus', 'started', 'grade'];
function liveSortValue(c: LiveClass, key: LiveKey) {
  switch (key) {
    case 'campus':
      return (c.campuses?.length ? c.campuses : [c.campus ?? '']).join(', ');
    case 'started':
      return c.startedAt;
    case 'grade':
      return c.gradeDivision;
    case 'teacher':
      return c.teacherName;
    case 'students':
      return c.studentCount;
  }
}

/** How often the list (counts, new/ended classes) is refreshed. */
/** Dec 8: 2 s, so the teacher's status follows within ~2 s (counts refresh every 4 s server-side). */
const POLL_MS = 2_000;
/** Cards per page. */
export const PAGE_SIZE = 12;

/** Ticking "now" for the elapsed-time badges (one timer for all cards). */
export function useNow(intervalMs = 1_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

function matchesCampus(c: LiveClass, campus: string): boolean {
  if (!campus) return true;
  const list = c.campuses && c.campuses.length > 0 ? c.campuses : c.campus ? [c.campus] : [];
  return list.some((x) => normalizeCampus(x) === campus);
}

/**
 * Admin -> Live classes overview: lightweight metadata cards ONLY.
 * No LiveKit connection, audio, or video streams start until the admin opens a class.
 */
export function OngoingClasses() {
  const [classes, setClasses] = useState<LiveClass[] | null>(null);
  const [error, setError] = useState('');
  const now = useNow();
  const gradeOptions = useGradeOptions();
  const [campus, setCampus] = useState('');
  const matching = classes && campus ? classes.filter((c) => matchesCampus(c, campus)) : classes;
  const sorting = useSortedRows<LiveClass, LiveKey>(matching ?? [], liveSortValue, LIVE_DEFAULT_SORT);
  const filtered = matching ? sorting.sorted : matching;
  const [page, setPage] = useState(0);
  const pages = filtered ? Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)) : 1;
  const safePage = Math.min(page, pages - 1);
  const shown = filtered ? filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE) : filtered;

  // Signed out / replaced (StaffSessionGuard shows why): stop polling.
  const sessionEnded = useSessionEnded();
  const [stopped, setStopped] = useState(false);
  const [endTarget, setEndTarget] = useState<LiveClass | null>(null);
  const [endingClass, setEndingClass] = useState(false);

  const load = useCallback(async () => {
    const { ok, status, data } = await api<{ classes: LiveClass[] }>('/api/admin/live');
    if (ok) {
      setClasses(data.classes);
      setError('');
    } else if (status === 401) {
      setStopped(true);
      setClasses([]);
    } else setError(data.error || 'Could not load ongoing classes');
  }, []);

  const confirmEndClass = async () => {
    if (!endTarget || endingClass) return;
    setEndingClass(true);
    const res = await requestAdminEndClass(endTarget.code);
    if (!res.ok) {
      setEndingClass(false);
      setEndTarget(null);
      setError(res.error || 'Could not end the class. Everyone is still in the room.');
      return;
    }
    const ended = endTarget;
    setClasses((list) =>
      list ? list.filter((x) => !(x.code === ended.code && x.sessionId === ended.sessionId)) : list
    );
    setEndTarget(null);
    setEndingClass(false);
    void load();
  };

  useEffect(() => {
    if (sessionEnded || stopped) return;
    void load();
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    const onVis = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [load, sessionEnded, stopped]);

  const emptyCount = (filtered ?? []).filter((c) => emptyRoomView(c)).length;
  return (
    <section aria-labelledby="ongoing-heading" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="ongoing-heading" className="font-display text-lg font-semibold">
          Live now {filtered ? `(${filtered.length})` : ''}
        </h2>
        {(gradeOptions.campuses.length > 1 || campus) && (
          <CampusSelect className="w-44 py-1.5 text-sm" value={campus} onChange={setCampus} options={gradeOptions} emptyLabel="All campuses" />
        )}
        <p className="text-xs text-slate-500">
          No video or audio streams here · click a class to watch and listen · refreshes every {POLL_MS / 1000}s
        </p>
      </div>
      {filtered && filtered.length > 1 && (
        <SortButtons
          options={[
            { key: 'campus', label: 'Campus' },
            { key: 'started', label: 'Started' },
            { key: 'grade', label: 'Grade' },
            { key: 'teacher', label: 'Teacher' },
            { key: 'students', label: 'Students' },
          ]}
          sort={sorting.sort}
          onSort={sorting.onSort}
        />
      )}
      {emptyCount > 0 && (
        <p data-testid="live-empty-count" className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-2 text-sm text-rose-100">
          {emptyCount === 1 ? '1 class has' : `${emptyCount} classes have`} an empty room: the teacher dropped and no students are connected. Each card has an End class button; nothing ends on its own.
        </p>
      )}
      {error && (
        <p className="rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm text-danger-fg" role="alert">
          {error}
        </p>
      )}
      {!shown ? (
        <p className="text-sm text-slate-400">Loading…</p>
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<IconVideo size={28} />}
          title={campus ? `No ${campus} classes are live right now` : 'No classes are live right now'}
          description="Classes appear here as soon as a teacher starts them."
        />
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {shown.map((c) => (
            <li key={`${c.code}:${c.sessionId}`}>
              <LiveClassCard c={c} now={now} onAskEnd={() => setEndTarget(c)} />
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <nav className="flex items-center justify-center gap-3 text-sm" aria-label="Pages">
          <button type="button" className="rounded-lg border border-white/10 px-3 py-1 disabled:opacity-40" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
            Previous
          </button>
          <span className="tabular-nums text-slate-400">
            Page {safePage + 1} of {pages}
          </span>
          <button type="button" className="rounded-lg border border-white/10 px-3 py-1 disabled:opacity-40" disabled={safePage >= pages - 1} onClick={() => setPage(safePage + 1)}>
            Next
          </button>
        </nav>
      )}
      <EndClassDialog
        open={!!endTarget}
        busy={endingClass}
        classLabel={endTarget ? `${endTarget.subject || endTarget.title} · ${endTarget.teacherName}` : undefined}
        onConfirm={() => void confirmEndClass()}
        onCancel={() => { setEndTarget(null); setEndingClass(false); }}
      />
    </section>
  );
}

const STATUS_STYLE: Record<TeacherStatusView['status'], string> = {
  connected: 'bg-emerald-500/15 text-emerald-300',
  background: 'bg-sky-500/15 text-sky-200',
  reconnecting: 'bg-amber-500/20 text-amber-200',
  away: 'bg-rose-500/20 text-rose-200',
  unknown: 'bg-white/5 text-slate-400',
};

/** Connected / Reconnecting · 4s / Away since 10:42 (older servers: from teacherConnected). */
function TeacherStatusBadge({ c, now }: { c: LiveClass; now: number }) {
  const v: TeacherStatusView = c.teacher ?? teacherLinkStatus({ now, beat: null, link: null, sfu: c.teacherConnected });
  const label = teacherStatusLabel(v);
  return (
    <span
      data-testid="teacher-status"
      data-status={v.status}
      title={label}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLE[v.status]}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${v.status === 'connected' ? 'bg-emerald-400' : v.status === 'away' ? 'bg-rose-400' : v.status === 'reconnecting' ? 'animate-pulse bg-amber-300' : 'bg-current'}`} aria-hidden />
      {label.replace(/^Teacher (\w)/, (_m, c: string) => c.toUpperCase())}
    </span>
  );
}

function LiveClassCard({ c, now, onAskEnd }: { c: LiveClass; now: number; onAskEnd: () => void }) {
  const elapsed = formatElapsed(now - new Date(c.startedAt).getTime());
  const students = `${c.studentCount} student${c.studentCount === 1 ? '' : 's'}`;
  const [menuOpen, setMenuOpen] = useState(false);
  const empty = emptyRoomView(c);

  useEffect(() => {
    if (!menuOpen) return;
    const close = () => setMenuOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [menuOpen]);

  return (
    <article
      data-empty={empty ? '1' : undefined}
      className={`group relative flex h-full flex-col overflow-visible rounded-2xl border bg-surface-2 transition hover:border-brand-400/60 ${empty ? 'border-rose-400/50' : 'border-white/10'}`}
    >
      <Link
        href={`/admin/live/${encodeURIComponent(c.code)}`}
        data-testid="live-class-card"
        className="flex h-full flex-col justify-between gap-3 p-4 focus-visible:outline-none"
        aria-label={`Open ${c.subject || c.title} (${c.gradeDivision}, ${c.teacherName})`}
      >
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 pr-8 text-[11px] font-medium">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/15 px-2 py-0.5 text-red-300">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" aria-hidden />
            Live · <span className="font-mono tabular-nums">{elapsed}</span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5 text-slate-300" title="Students connected now">
            <IconUsers size={12} />
            <span className="tabular-nums">{c.studentCount}</span>
            <span className="sr-only">{students}</span>
          </span>
        </div>
        <div>
          <p className="truncate text-base font-semibold text-white group-hover:text-brand-200">{c.subject || c.title}</p>
          <p className="mt-0.5 line-clamp-2 text-xs text-slate-300">{c.gradeDivision}</p>
        </div>
      </div>

      <div className="space-y-1.5 border-t border-white/5 pt-2.5 text-xs text-slate-400">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-slate-200">{c.teacherName}</p>
          <TeacherStatusBadge c={c} now={now} />
        </div>
        {!!c.teacherDrops?.length && (
          <p data-testid="teacher-drops" className="truncate text-[11px] text-amber-300" title={c.teacherDrops.length + ' connection drops (newest first). Open the live view for details.'}>
            ⚠ {c.teacherDrops.length} drop{c.teacherDrops.length === 1 ? '' : 's'} · last {formatTime(c.teacherDrops[0]!.at)}: {dropCause(c.teacherDrops[0]!).toLowerCase()}
          </p>
        )}
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>Started {formatTime(c.startedAt)}</span>
          <span className="font-medium text-brand-300 group-hover:text-brand-200">Open live view →</span>
        </div>
      </div>
      </Link>
      {empty && (
        <div
          data-testid="live-card-empty"
          className="mx-3 mb-3 flex items-center justify-between gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-100"
          title="No students and no teacher are connected. The class stays open until someone ends it; the teacher can still come back."
        >
          <span className="min-w-0 truncate font-medium">{emptyRoomLabel(empty)}</span>
          <button
            type="button"
            data-testid="live-card-empty-end"
            className="shrink-0 rounded-lg bg-rose-500/80 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-500"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onAskEnd();
            }}
          >
            End class
          </button>
        </div>
      )}
      <div className="absolute right-2 top-2 z-10">
        <button
          type="button"
          data-testid="live-card-menu"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={`More actions for ${c.subject || c.title}`}
          className="inline-flex h-8 min-w-8 items-center justify-center rounded-lg border border-white/10 bg-ink-950/80 px-2 text-sm leading-none text-slate-200 hover:bg-white/10"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenuOpen((v) => !v);
          }}
        >
          ⋯
        </button>
        {menuOpen && (
          <div role="menu" className="absolute right-0 mt-1 w-40 rounded-xl border border-white/10 bg-surface-1 py-1 shadow-lift">
            <button
              type="button"
              role="menuitem"
              data-testid="live-card-end-class"
              className="block w-full px-3 py-2 text-left text-sm text-red-300 hover:bg-red-500/10"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMenuOpen(false);
                onAskEnd();
              }}
            >
              End class
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
