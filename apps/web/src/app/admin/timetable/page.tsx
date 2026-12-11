'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AdminShell } from '@/components/admin/AdminShell';
import { StaffMeetingSchedule } from '@/components/admin/StaffMeetingSchedule';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { assignedChoices } from '@/lib/assignedAudience';
import { normalizeGrade, type Assignment } from '@/lib/grades';
import { CampusSelect, CampusesPicker, DivisionSelect, DivisionsPicker, GradeSelect, defaultCampus, useGradeOptions } from '@/components/admin/GradePickers';
import { api } from '@/lib/clientFetch';
import { cn } from '@/lib/cn';
import { modifyLabel, substituteProblem } from '@/lib/overrideRules';
import { academicYearChoices } from '@/lib/academicYear';
import { formatDate } from '@/lib/timeFormat';
import { slotClashes } from '@/lib/timetableClashes';
import { FormMessage, useFormMessage } from '@/components/admin/FormMessage';
import { SortHeader, useSortedRows } from '@/components/admin/SortHeader';
import {
  DAY_NAMES,
  WEEK_ORDER,
  classOptionLabel,
  dayRank,
  gradeDivLabel,
  groupChanges,
  slotCampuses,
  slotsOnDate,
  teacherClassesOn,
  teachersOnDate,
  weekGrid,
  type ChangeItem,
} from '@/lib/timetableView';

type Teacher = { id: string; name: string; disabled: boolean; assignments?: Assignment[] };
type Slot = {
  id: string;
  teacherId: string;
  teacherName: string;
  campus: string;
  /** Every campus the slot covers (primary first). */
  campuses?: string[];
  grade: string;
  divisions: string[];
  allDivisions: boolean;
  audience: string;
  subject: string;
  weekday: number;
  start: string;
  end: string;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  academicYear?: string;
};
type Override = {
  id: string;
  kind: 'CANCEL' | 'MODIFY' | 'EXTRA';
  date: string;
  slotLabel: string | null;
  teacherName: string | null;
  teacherId?: string | null;
  originalTeacherId?: string | null;
  originalTeacherName?: string | null;
  label?: string | null;
  /** Merged into this class that day (substitution merge). */
  mergedInto?: string | null;
  audience: string | null;
  subject: string | null;
  start: string | null;
  end: string | null;
  note: string | null;
  /** Both halves of a one-day teacher swap share it (Dec 6, #126). */
  swapGroup?: string | null;
  sortMinute?: number | null;
  sortCampus?: string | null;
  sortGrade?: string | null;
};
/** One-off change kinds in the form (Dec 6, #119 #126); Substitute and Time change are stored as MODIFY. */
type ChangeForm = 'CANCEL' | 'SUBSTITUTE' | 'TIME' | 'SWAP' | 'EXTRA';
type Data = { timezone: string; today: string; teachers: Teacher[]; slots: Slot[]; overrides: Override[]; academicYear?: string | null };

const DAYS = DAY_NAMES;
const DAY_ORDER = WEEK_ORDER;
type SlotKey = 'campus' | 'day' | 'start' | 'grade' | 'subject' | 'teacher';
const SLOT_DEFAULT_SORT: SlotKey[] = ['campus', 'day', 'start', 'grade'];
type ChangeKey = 'campus' | 'date' | 'time' | 'grade' | 'kind' | 'class';
const CHANGE_DEFAULT_SORT: ChangeKey[] = ['campus', 'date', 'time', 'grade'];

const emptySlot = {
  teacherId: '',
  /** Any combination of campuses, like divisions (Nov 25). */
  campuses: [] as string[],
  grade: '',
  divisions: '',
  subject: '',
  weekday: 1,
  /** New slots: every picked day gets its own weekly slot. */
  weekdays: [1] as number[],
  start: '09:00',
  end: '09:45',
  effectiveFrom: '',
  effectiveTo: '',
};

export default function TimetablePage() {
  return (
    <AdminShell title="Timetable">
      <div className="space-y-6">
        <TimetableEditor />
        <StaffMeetingSchedule />
      </div>
    </AdminShell>
  );
}

function slotSortValue(s: Slot, key: SlotKey) {
  switch (key) {
    case 'campus':
      return slotCampuses(s).join(', ');
    case 'day':
      return dayRank(s.weekday);
    case 'start':
      return `${s.start}-${s.end}`;
    case 'grade':
      return gradeDivLabel(s);
    case 'subject':
      return s.subject;
    case 'teacher':
      return s.teacherName;
  }
}

function changeRow(item: ChangeItem<Override>): Override {
  return item.type === 'swap' ? item.rows[0] : item.row;
}

function changeKindLabel(o: Override, swap: boolean): string {
  if (swap) return 'Swapped';
  if (o.mergedInto) return 'Merged';
  if (o.kind === 'CANCEL') return 'Cancelled';
  if (o.kind === 'EXTRA') return 'Extra';
  return o.label ?? modifyLabel(o);
}

function changeSortValue(item: ChangeItem<Override>, key: ChangeKey) {
  const o = changeRow(item);
  switch (key) {
    case 'campus':
      return o.sortCampus ?? '';
    case 'date':
      return o.date;
    case 'time':
      return o.sortMinute ?? null;
    case 'grade':
      return o.sortGrade ?? '';
    case 'kind':
      return changeKindLabel(o, item.type === 'swap');
    case 'class':
      return o.slotLabel ?? `${o.subject ?? ''} ${o.audience ?? ''}`;
  }
}

function TimetableEditor() {
  const [mode, setMode] = useState<'school' | 'teacher' | 'grade'>('school');
  /** Whole-school list filters (Dec 7 audit: 100 classes a day is ~600 rows a week). '' = all. */
  const [schoolDay, setSchoolDay] = useState('');
  const [schoolCampus, setSchoolCampus] = useState('');
  const [confirm, confirmDialog] = useConfirm();
  const [teacherId, setTeacherId] = useState('');
  const [campus, setCampus] = useState('');
  const [grade, setGrade] = useState('');
  const [division, setDivision] = useState('');
  const [view, setView] = useState<Data | null>(null);
  const [all, setAll] = useState<Data | null>(null);
  /** Loading problems only; each form has its own message under its button (#120). */
  const [error, setError] = useState('');
  const slotMsg = useFormMessage();
  const ovMsg = useFormMessage();
  const gridMsg = useFormMessage();
  /** By teacher / by grade-division: a list or a week grid (#121). */
  const [layout, setLayout] = useState<'list' | 'week'>('list');
  const [slotForm, setSlotForm] = useState(emptySlot);
  const [editingId, setEditingId] = useState<string | null>(null);
  const gradeOptions = useGradeOptions();
  const [year, setYear] = useState('');
  const [years, setYears] = useState<string[]>([]);
  /** The current academic year (server clock + configured start month); default for new classes. */
  const [currentYear, setCurrentYear] = useState('');
  const [slotYear, setSlotYear] = useState('');
  const [ovYear, setOvYear] = useState('');
  const yearChoices = useMemo(() => academicYearChoices(years, currentYear), [years, currentYear]);
  const [ov, setOv] = useState({
    kind: 'CANCEL' as ChangeForm,
    date: '',
    /** Whose class changes (Cancel / Substitute / Time change), or Teacher 1 of a swap. */
    fromTeacherId: '',
    slotId: '',
    /** Substitute, or the teacher of an extra class. */
    teacherId: '',
    /** Swap: Teacher 2 and their class. */
    teacher2Id: '',
    slotB: '',
    campuses: [] as string[],
    grade: '',
    divisions: '',
    subject: '',
    start: '',
    end: '',
    note: '',
  });

  const load = useCallback(async () => {
    const qs = new URLSearchParams();
    if (mode === 'teacher' && teacherId) qs.set('teacherId', teacherId);
    if (mode === 'grade' && grade) {
      if (campus) qs.set('campus', campus);
      qs.set('grade', grade);
      if (division) qs.set('division', division);
    }
    if (year) qs.set('year', year);
    const [v, a] = await Promise.all([api<Data>(`/api/admin/timetable?${qs}`), api<Data>('/api/admin/timetable')]);
    if (v.ok) setView(v.data);
    else setError(v.data.error || 'Could not load timetable');
    if (a.ok) setAll(a.data);
  }, [mode, teacherId, campus, grade, division, year]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    api<{ years: { label: string; active: boolean }[]; current?: string }>('/api/admin/academic-years').then(({ ok, data }) => {
      if (!ok) return;
      setYears(data.years.filter((y) => y.active).map((y) => y.label));
      if (data.current) {
        setCurrentYear(data.current);
        setSlotYear((v) => v || data.current!);
        setOvYear((v) => v || data.current!);
      }
    });
  }, []);

  useEffect(() => {
    if (all && !ov.date) setOv((o) => ({ ...o, date: all.today }));
  }, [all, ov.date]);

  // "Give a substitute" from the Live tab's late list (Dec 7 audit): opens the
  // one-off change form with that class picked. ?sub=slot:<slotId>:<date>&teacher=<id>
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const m = /^slot:([^:]+):(\d{4}-\d{2}-\d{2})$/.exec(q.get('sub') ?? '');
    const from = q.get('teacher') ?? '';
    if (!m || !from) return;
    setOv((o) => ({ ...o, ...emptyOv, kind: 'SUBSTITUTE', date: m[2]!, fromTeacherId: from, slotId: m[1]! }));
    requestAnimationFrame(() => document.getElementById('one-off')?.scrollIntoView({ block: 'start' }));
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showGrid = mode === 'school' ? true : mode === 'teacher' ? !!teacherId : !!grade;
  const clashes = useMemo(() => slotClashes(view?.slots ?? []), [view]);

  async function saveSlot(e: React.FormEvent, force = false) {
    e.preventDefault?.();
    slotMsg.clear();
    const days = editingId ? [Number(slotForm.weekday)] : slotForm.weekdays;
    if (!days.length) {
      slotMsg.error('Pick at least one day.');
      return;
    }
    const campuses = slotForm.campuses.length ? slotForm.campuses : [slotDefaultCampus].filter(Boolean);
    if (!campuses.length) {
      slotMsg.error('Pick at least one campus.');
      return;
    }
    const body = {
      ...slotForm,
      campus: campuses[0],
      campuses,
      weekday: days[0],
      weekdays: editingId ? undefined : days,
      effectiveFrom: slotForm.effectiveFrom || null,
      effectiveTo: slotForm.effectiveTo || null,
      academicYear: slotYear || year || undefined,
      force,
    };
    const { ok, data } = await api<{ canForce?: boolean }>(
      editingId ? `/api/admin/timetable/slots/${editingId}` : '/api/admin/timetable/slots',
      { method: editingId ? 'PUT' : 'POST', body }
    );
    if (!ok) {
      if (data.canForce && (await confirm({ title: 'Save anyway?', body: data.error, confirmLabel: 'Save anyway', tone: 'primary' })))
        return saveSlot(e, true);
      slotMsg.error(data.error || 'Could not save');
      return;
    }
    slotMsg.ok(editingId ? 'Slot updated.' : days.length > 1 ? `${days.length} weekly slots added (${days.map((d) => DAYS[d]).join(', ')}).` : 'Slot added.');
    setEditingId(null);
    setSlotForm({
      ...emptySlot,
      teacherId: slotForm.teacherId,
      campuses: slotForm.campuses,
      grade: slotForm.grade,
      divisions: slotForm.divisions,
      weekdays: slotForm.weekdays,
    });
    void load();
  }

  function editSlot(s: Slot) {
    setEditingId(s.id);
    setSlotForm({
      teacherId: s.teacherId,
      campuses: s.campuses?.length ? s.campuses : [s.campus],
      grade: s.grade,
      divisions: s.allDivisions ? 'ALL' : s.divisions.join(', '),
      subject: s.subject,
      weekday: s.weekday,
      weekdays: [s.weekday],
      start: s.start,
      end: s.end,
      effectiveFrom: s.effectiveFrom ?? '',
      effectiveTo: s.effectiveTo ?? '',
    });
    if (s.academicYear) setSlotYear(s.academicYear);
    document.getElementById('slot-form')?.scrollIntoView({ behavior: 'smooth' });
  }

  async function removeSlot(s: Slot) {
    const go = await confirm({
      title: `Delete ${s.subject} (${s.audience}) on ${DAYS[s.weekday]} at ${s.start}?`,
      body: 'The weekly slot stops from now on. Past classes and attendance are kept.',
      confirmLabel: 'Delete slot',
    });
    if (!go) return;
    const { ok, data } = await api(`/api/admin/timetable/slots/${s.id}`, { method: 'DELETE' });
    if (!ok) gridMsg.error(data.error || 'Delete failed');
    else gridMsg.ok('Slot deleted.');
    void load();
  }

  const emptyOv = { fromTeacherId: '', slotId: '', teacherId: '', teacher2Id: '', slotB: '', campuses: [] as string[], grade: '', divisions: '', subject: '', start: '', end: '', note: '' };

  async function saveSwap() {
    if (!ov.slotId || !ov.slotB) {
      ovMsg.error('Pick both classes.');
      return;
    }
    const { ok, data } = await api('/api/admin/timetable/swap', {
      body: { date: ov.date, slotA: ov.slotId, slotB: ov.slotB, note: ov.note || null, academicYear: ovYear || undefined },
    });
    if (!ok) {
      ovMsg.error(data.error || 'Could not save the swap');
      return;
    }
    ovMsg.ok('Classes swapped for that day.');
    setOv({ ...ov, ...emptyOv });
    void load();
  }

  async function saveOverride(e: React.FormEvent, force = false, mergeInto: string | null = null) {
    e.preventDefault?.();
    ovMsg.clear();
    if (ov.kind === 'SWAP') return saveSwap();
    const picked = ov.kind !== 'EXTRA' ? slotsForDate.find((s) => s.id === ov.slotId) : undefined;
    if (ov.kind !== 'EXTRA' && !picked) {
      ovMsg.error('Pick the class.');
      return;
    }
    const kind = ov.kind === 'SUBSTITUTE' || ov.kind === 'TIME' ? 'MODIFY' : ov.kind;
    const same = substituteProblem(kind, ov.kind === 'SUBSTITUTE' ? ov.teacherId || null : null, picked?.teacherId, picked?.teacherName);
    if (same) {
      ovMsg.error(same);
      return;
    }
    if (ov.kind === 'TIME' && picked && ov.start === picked.start && ov.end === picked.end) {
      ovMsg.error('That is already the class time. Change the start or end.');
      return;
    }
    const ovCampuses = ov.campuses.length ? ov.campuses : [defaultCampus(gradeOptions)].filter(Boolean);
    const extra = ov.kind === 'EXTRA';
    const body = {
      kind,
      date: ov.date,
      slotId: extra ? null : ov.slotId || null,
      // Substitute: the new teacher (time stays); Time change: time only.
      teacherId: ov.kind === 'SUBSTITUTE' || extra ? ov.teacherId || null : null,
      campus: extra ? ovCampuses[0] || null : null,
      campuses: extra ? ovCampuses : null,
      grade: extra ? ov.grade || null : null,
      divisions: extra ? ov.divisions || null : null,
      subject: ov.kind === 'SUBSTITUTE' || extra ? ov.subject || null : null,
      start: ov.kind === 'TIME' || extra ? ov.start || null : null,
      end: ov.kind === 'TIME' || extra ? ov.end || null : null,
      note: ov.note || null,
      academicYear: ovYear || undefined,
      force,
      mergeInto,
    };
    const { ok, data } = await api<{ canForce?: boolean; canMerge?: boolean; mergeInto?: string; mergeLabel?: string }>(
      '/api/admin/timetable/overrides',
      { body }
    );
    if (!ok) {
      // The substitute teaches the same grade then (Dec 3, #89): offer to merge the classes.
      if (data.canMerge && data.mergeInto) {
        const go = await confirm({
          title: 'Merge into their class?',
          body: `${data.error}\n\nThe students of this class join that class for ${ov.date}. Removing this change later separates them again.`,
          confirmLabel: 'Merge into their class',
          tone: 'primary',
        });
        if (go) return saveOverride(e, force, data.mergeInto);
        return;
      }
      if (data.canForce && (await confirm({ title: 'Save anyway?', body: data.error, confirmLabel: 'Save anyway', tone: 'primary' })))
        return saveOverride(e, true);
      ovMsg.error(data.error || 'Could not save');
      return;
    }
    ovMsg.ok(mergeInto ? 'Classes merged for that day.' : 'Change saved.');
    setOv({ ...ov, ...emptyOv });
    void load();
  }

  async function removeChange(item: ChangeItem<Override>) {
    const swap = item.type === 'swap';
    const go = await confirm({
      title: swap ? 'Remove this swap?' : 'Remove this change?',
      body: swap ? 'Both teachers go back to their own classes on that date.' : 'The regular timetable applies again on that date.',
      confirmLabel: swap ? 'Remove swap' : 'Remove change',
    });
    if (!go) return;
    const id = item.type === 'swap' ? item.rows[0].id : item.row.id;
    const { ok, data } = await api(`/api/admin/timetable/overrides/${id}`, { method: 'DELETE' });
    if (!ok) ovMsg.error(data.error || 'Could not remove the change');
    else ovMsg.ok(swap ? 'Swap removed.' : 'Change removed.');
    void load();
  }

  const teachers = all?.teachers ?? view?.teachers ?? [];
  // Weekly slots: only the chosen teacher's assigned campus / grade / divisions
  // (one-off extra classes below keep every option).
  const slotTeacher = teachers.find((t) => t.id === slotForm.teacherId);
  const masterDivisionsOf = (g: string) => gradeOptions.grades.find((x) => x.name === normalizeGrade(g))?.divisions;
  const slotChoices = assignedChoices(slotTeacher?.assignments ?? [], slotForm.campuses, slotForm.grade, masterDivisionsOf(slotForm.grade));
  const slotDefaultCampus = slotChoices.campuses.length === 1 ? slotChoices.campuses[0]! : '';
  const allSlots = all?.slots ?? [];
  const slotsForDate = slotsOnDate(allSlots, ov.date);
  const teachersThatDay = teachersOnDate(allSlots, ov.date);
  const fromClasses = teacherClassesOn(allSlots, ov.date, ov.fromTeacherId);
  const picked = slotsForDate.find((s) => s.id === ov.slotId);
  const t2Classes = teacherClassesOn(allSlots, ov.date, ov.teacher2Id);
  const changeItems = useMemo(() => groupChanges(all?.overrides ?? []), [all]);
  const changes = useSortedRows<ChangeItem<Override>, ChangeKey>(changeItems, changeSortValue, CHANGE_DEFAULT_SORT);
  const listSlots = useMemo(() => {
    const all = view?.slots ?? [];
    if (mode !== 'school') return all;
    return all.filter(
      (s) => (!schoolDay || String(s.weekday) === schoolDay) && (!schoolCampus || (s.campuses?.length ? s.campuses : [s.campus]).includes(schoolCampus))
    );
  }, [view, mode, schoolDay, schoolCampus]);
  const slotRows = useSortedRows<Slot, SlotKey>(listSlots, slotSortValue, SLOT_DEFAULT_SORT);
  const grid = useMemo(() => weekGrid(view?.slots ?? []), [view]);
  const gridAllowed = mode !== 'school';
  const showWeek = gridAllowed && layout === 'week';

  /** Week grid, empty cell: start a new weekly slot at that day and time. */
  function addAt(weekday: number, start: string, end: string) {
    setEditingId(null);
    setSlotForm({
      ...emptySlot,
      teacherId: mode === 'teacher' ? teacherId : slotForm.teacherId,
      campuses: mode === 'grade' && campus ? [campus] : slotForm.campuses,
      grade: mode === 'grade' ? grade : slotForm.grade,
      divisions: mode === 'grade' ? division : slotForm.divisions,
      weekday,
      weekdays: [weekday],
      start,
      end,
    });
    document.getElementById('slot-form')?.scrollIntoView({ behavior: 'smooth' });
  }

  return (
    <div className="space-y-6">
      {confirmDialog}
      {error && (
        <p className="rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm text-danger-fg" role="alert">
          {error}
        </p>
      )}

      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex rounded-xl border border-white/10 p-1">
            {(['school', 'teacher', 'grade'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className={cn('rounded-lg px-3 py-1.5 text-sm font-medium', mode === m ? 'bg-brand-600 text-white' : 'text-slate-400 hover:text-white')}
              >
                {m === 'school' ? 'Whole school' : m === 'teacher' ? 'By teacher' : 'By grade-division'}
              </button>
            ))}
          </div>
          <label className="block text-sm">
            <span className="label">Academic year</span>
            <select className="input" value={year} onChange={(e) => setYear(e.target.value)} aria-label="Academic year">
              <option value="">All years</option>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          {mode === 'school' ? (
            <>
              <label className="block text-sm">
                <span className="label">Day</span>
                <select className="input" value={schoolDay} onChange={(e) => setSchoolDay(e.target.value)} data-testid="tt-school-day">
                  <option value="">All days</option>
                  {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                    <option key={d} value={String(d)}>
                      {DAYS[d]}
                    </option>
                  ))}
                </select>
              </label>
              <CampusSelect className="w-40" value={schoolCampus} onChange={setSchoolCampus} options={gradeOptions} emptyLabel="All campuses" />
              <p className="self-center text-xs text-slate-400" data-testid="tt-count">
                {listSlots.length} {listSlots.length === 1 ? 'class' : 'classes'}
              </p>
            </>
          ) : mode === 'teacher' ? (
            <select className="input max-w-xs" value={teacherId} onChange={(e) => setTeacherId(e.target.value)} aria-label="Teacher">
              <option value="">Choose a teacher…</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.disabled ? ' (disabled)' : ''}
                </option>
              ))}
            </select>
          ) : (
            <>
              <CampusSelect className="w-40" value={campus} onChange={setCampus} options={gradeOptions} emptyLabel="All campuses" />
              <GradeSelect
                className="w-40"
                value={grade}
                onChange={(g) => {
                  setGrade(g);
                  setDivision('');
                }}
                options={gradeOptions}
                emptyLabel="Choose a grade…"
              />
              <DivisionSelect className="w-40" grade={grade} value={division} onChange={setDivision} options={gradeOptions} campuses={campus ? [campus] : null} ariaLabel="Division (optional)" />
            </>
          )}
          {gridAllowed && (
            <div className="flex rounded-xl border border-white/10 p-1" role="group" aria-label="Layout">
              {(['list', 'week'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={layout === l}
                  data-testid={`layout-${l}`}
                  onClick={() => setLayout(l)}
                  className={cn('rounded-lg px-3 py-1.5 text-sm font-medium', layout === l ? 'bg-brand-600 text-white' : 'text-slate-400 hover:text-white')}
                >
                  {l === 'list' ? 'List' : 'Week grid'}
                </button>
              ))}
            </div>
          )}
          <p className="text-xs text-slate-400">Times are school time ({view?.timezone ?? '…'}).</p>
        </div>

        {showGrid && clashes.size > 0 && (
          <p className="mt-4 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100" role="status">
            {clashes.size} slot{clashes.size === 1 ? '' : 's'} clash (same teacher, or the same class twice, at overlapping times). They are marked below.
          </p>
        )}
        <FormMessage msg={gridMsg.msg} onClose={gridMsg.clear} testId="grid-msg" />
        {showGrid ? (
          showWeek ? (
            <div className="tt-scroll mt-5" data-testid="tt-week">
              <table className="tt-week w-full min-w-[720px] border-separate border-spacing-1 text-xs">
                <thead>
                  <tr>
                    <th scope="col" className="w-20 px-1 text-left text-2xs font-semibold uppercase tracking-wider text-slate-400">
                      Time
                    </th>
                    {DAY_ORDER.map((d) => (
                      <th key={d} scope="col" className="px-1 text-left text-2xs font-semibold uppercase tracking-wider text-slate-400">
                        {DAYS[d]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {grid.times.map((t) => (
                    <tr key={t.key}>
                      <th scope="row" className="whitespace-nowrap px-1 text-left align-top font-mono font-normal text-brand-300">
                        {t.start}–{t.end}
                      </th>
                      {DAY_ORDER.map((d) => {
                        const here = grid.cell(d, t.key);
                        return (
                          <td key={d} className="align-top">
                            {here.length ? (
                              here.map((s) => (
                                <button
                                  key={s.id}
                                  type="button"
                                  data-testid="tt-cell-slot"
                                  title="Edit this slot"
                                  onClick={() => editSlot(s)}
                                  className={cn(
                                    'mb-1 block w-full rounded-lg border bg-white/[0.03] p-1.5 text-left hover:border-brand-400/60',
                                    clashes.has(s.id) ? 'border-amber-400/60' : 'border-white/10',
                                    editingId === s.id && 'border-brand-400'
                                  )}
                                >
                                  {clashes.has(s.id) && <span className="block font-semibold text-amber-200">Clash</span>}
                                  <span className="block font-semibold text-white">{s.subject}</span>
                                  <span className="block text-slate-400">
                                    {mode === 'teacher' ? `${gradeDivLabel(s)} · ${slotCampuses(s).join(', ')}` : s.teacherName}
                                  </span>
                                </button>
                              ))
                            ) : (
                              <button
                                type="button"
                                className="block h-full min-h-[44px] w-full rounded-lg border border-dashed border-white/5 text-slate-600 hover:border-white/20 hover:text-slate-300"
                                aria-label={`Add a weekly slot on ${DAYS[d]} at ${t.start}`}
                                onClick={() => addAt(d, t.start, t.end)}
                              >
                                +
                              </button>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  {!grid.times.length && (
                    <tr>
                      <td colSpan={8} className="px-1 py-3 text-slate-500">
                        No weekly classes.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="tt-scroll tt-list-box mt-5" data-testid="tt-list">
              <table className="tt-stack w-full text-sm sm:min-w-[640px]">
                <thead className="tt-sticky">
                  <tr>
                    <SortHeader label="Day" sortKey="day" sort={slotRows.sort} onSort={slotRows.onSort} />
                    <SortHeader label="Time" sortKey="start" sort={slotRows.sort} onSort={slotRows.onSort} />
                    <SortHeader label="Subject" sortKey="subject" sort={slotRows.sort} onSort={slotRows.onSort} />
                    <SortHeader label="Class" sortKey="grade" sort={slotRows.sort} onSort={slotRows.onSort} />
                    <SortHeader label="Campus" sortKey="campus" sort={slotRows.sort} onSort={slotRows.onSort} />
                    <SortHeader label="Teacher" sortKey="teacher" sort={slotRows.sort} onSort={slotRows.onSort} />
                    <th scope="col" className="px-2 py-2">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {slotRows.sorted.map((s) => (
                    <tr key={s.id} data-testid="tt-row" className={cn(clashes.has(s.id) && 'bg-amber-500/10', editingId === s.id && 'bg-brand-600/10')}>
                      <td className="px-2 py-1.5 text-slate-300">{DAYS[s.weekday]}</td>
                      <td className="whitespace-nowrap px-2 py-1.5 font-mono text-brand-300">
                        {s.start}–{s.end}
                        {clashes.has(s.id) && <span className="ml-2 font-sans text-xs font-semibold text-amber-200">Clash</span>}
                      </td>
                      <td className="px-2 py-1.5 font-medium text-white">{s.subject}</td>
                      <td className="px-2 py-1.5 text-slate-300">
                        {gradeDivLabel(s)}
                        {(s.effectiveFrom || s.effectiveTo) && (
                          <span className="block text-xs text-slate-500">
                            {s.effectiveFrom ? formatDate(s.effectiveFrom, { weekday: false }) : '…'} → {s.effectiveTo ? formatDate(s.effectiveTo, { weekday: false }) : '…'}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-slate-300">{slotCampuses(s).join(', ')}</td>
                      <td className="px-2 py-1.5 text-slate-300">{s.teacherName}</td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right">
                        <button type="button" className="min-h-[28px] rounded px-1.5 text-xs text-brand-300 hover:bg-white/5 hover:underline" onClick={() => editSlot(s)}>
                          Edit
                        </button>
                        <button type="button" className="min-h-[28px] rounded px-1.5 text-xs text-red-300 hover:bg-white/5 hover:underline" onClick={() => void removeSlot(s)}>
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!slotRows.sorted.length && (
                    <tr>
                      <td colSpan={7} className="px-2 py-3 text-slate-500">
                        No weekly classes.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <p className="mt-5 text-sm text-slate-400">
            {mode === 'teacher' ? 'Choose a teacher to see their week.' : 'Choose a grade (and optionally a division) to see its week.'}
          </p>
        )}
      </Card>

      <Card id="slot-form">
        <CardHeader
          title={editingId ? 'Edit weekly slot' : 'Add weekly slot'}
          subtitle={
            editingId
              ? 'Repeats every week. Changing the day moves this slot.'
              : 'Repeats every week. Pick one or more days (one slot per day), and one division, several to combine them, or All divisions for the whole grade. Lists come from Campuses & grades.'
          }
        />
        <form onSubmit={(e) => void saveSlot(e)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block">
            <span className="label">Teacher</span>
            <select
              className="input"
              required
              value={slotForm.teacherId}
              onChange={(e) => {
                const id = e.target.value;
                const t = teachers.find((x) => x.id === id);
                // A new teacher: keep only the audience they are assigned.
                const keep = assignedChoices(t?.assignments ?? [], slotForm.campuses, slotForm.grade, masterDivisionsOf(slotForm.grade));
                const campuses = slotForm.campuses.filter((c) => keep.campuses.includes(c));
                const grade = keep.grades.includes(slotForm.grade) && campuses.length === slotForm.campuses.length ? slotForm.grade : '';
                setSlotForm({ ...slotForm, teacherId: id, campuses, grade, divisions: grade ? slotForm.divisions : '' });
              }}
            >
              <option value="">Choose…</option>
              {teachers.filter((t) => !t.disabled || t.id === slotForm.teacherId).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <div className="block sm:col-span-2 lg:col-span-1">
            <span className="label">Campuses</span>
            {!slotTeacher ? (
              <p className="input text-slate-500">Choose a teacher first</p>
            ) : !slotChoices.campuses.length ? (
              <p className="input text-amber-300" data-testid="slot-no-assignments">
                No classes assigned to {slotTeacher.name} (Teachers page). Use a one-off extra class instead.
              </p>
            ) : (
              <CampusesPicker
                value={slotForm.campuses.length ? slotForm.campuses : [slotDefaultCampus].filter(Boolean)}
                onChange={(c) => setSlotForm({ ...slotForm, campuses: c })}
                options={gradeOptions}
                only={slotChoices.campuses}
              />
            )}
          </div>
          <label className="block">
            <span className="label">Grade</span>
            <GradeSelect
              required
              value={slotForm.grade}
              onChange={(g) => setSlotForm({ ...slotForm, grade: g, divisions: g === slotForm.grade ? slotForm.divisions : '' })}
              options={gradeOptions}
              only={slotChoices.grades}
            />
          </label>
          <div className="block sm:col-span-2 lg:col-span-1">
            <span className="label">Divisions</span>
            <DivisionsPicker
              grade={slotForm.grade}
              value={slotForm.divisions}
              onChange={(d) => setSlotForm((f) => ({ ...f, divisions: d }))}
              options={gradeOptions}
              campuses={slotForm.campuses}
              only={slotChoices.divisions}
              allowAll={slotChoices.allowAll}
            />
          </div>
          <label className="block">
            <span className="label">Subject</span>
            <input className="input" required value={slotForm.subject} onChange={(e) => setSlotForm({ ...slotForm, subject: e.target.value })} placeholder="e.g. Mathematics" />
          </label>
          <div className="block sm:col-span-2">
            <span className="label">{editingId ? 'Day' : 'Days'}</span>
            <div className="flex min-h-[42px] flex-wrap items-center gap-1.5 rounded-xl border border-white/10 bg-black/20 p-1.5" role="group" aria-label="Days">
              {DAY_ORDER.map((d) => {
                const on = editingId ? slotForm.weekday === d : slotForm.weekdays.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    className={cn(
                      'day-chip rounded-lg border px-2.5 py-1 text-xs font-medium transition',
                      on ? 'border-brand-400/60 bg-brand-600 text-white' : 'border-white/10 text-slate-300 hover:border-white/30'
                    )}
                    onClick={() =>
                      editingId
                        ? setSlotForm({ ...slotForm, weekday: d, weekdays: [d] })
                        : setSlotForm({
                            ...slotForm,
                            weekdays: on ? slotForm.weekdays.filter((x) => x !== d) : [...slotForm.weekdays, d],
                          })
                    }
                  >
                    {DAYS[d]}
                  </button>
                );
              })}
              {!editingId && (
                <button
                  type="button"
                  className="ml-auto min-h-6 px-1 text-2xs text-slate-400 hover:text-white"
                  onClick={() => setSlotForm({ ...slotForm, weekdays: slotForm.weekdays.length >= 5 ? [] : [1, 2, 3, 4, 5] })}
                >
                  {slotForm.weekdays.length >= 5 ? 'Clear' : 'Mon–Fri'}
                </button>
              )}
            </div>
          </div>
          <label className="block">
            <span className="label">Start</span>
            <input className="input" type="time" required value={slotForm.start} onChange={(e) => setSlotForm({ ...slotForm, start: e.target.value })} />
          </label>
          <label className="block">
            <span className="label">End</span>
            <input className="input" type="time" required value={slotForm.end} onChange={(e) => setSlotForm({ ...slotForm, end: e.target.value })} />
          </label>
          <label className="block">
            <span className="label">Starts on (optional)</span>
            <input className="input" type="date" value={slotForm.effectiveFrom} onChange={(e) => setSlotForm({ ...slotForm, effectiveFrom: e.target.value })} />
          </label>
          <label className="block">
            <span className="label">Ends on (optional)</span>
            <input className="input" type="date" value={slotForm.effectiveTo} onChange={(e) => setSlotForm({ ...slotForm, effectiveTo: e.target.value })} />
          </label>
          <label className="block">
            <span className="label">Academic year</span>
            <select className="input" value={slotYear} onChange={(e) => setSlotYear(e.target.value)} aria-label="Academic year for this slot">
              {yearChoices.map((y) => (
                <option key={y} value={y}>
                  {y}
                  {y === currentYear ? ' (current)' : ''}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
            <Button type="submit">{editingId ? 'Save changes' : slotForm.weekdays.length > 1 ? `Add ${slotForm.weekdays.length} slots` : 'Add slot'}</Button>
            {editingId && (
              <Button
                variant="ghost"
                onClick={() => {
                  setEditingId(null);
                  setSlotForm(emptySlot);
                  setSlotYear(currentYear);
                }}
              >
                Cancel
              </Button>
            )}
          </div>
          <div className="sm:col-span-2 lg:col-span-4">
            <FormMessage msg={slotMsg.msg} onClose={slotMsg.clear} testId="slot-msg" />
          </div>
        </form>
      </Card>

      <Card id="one-off">
        <CardHeader
          title="One-off changes"
          subtitle="For one date: cancel a class, give it a substitute teacher, change its time, swap two teachers' classes, or add an extra class."
        />
        <form onSubmit={(e) => void saveOverride(e)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="ov-form">
          <label className="block">
            <span className="label">Change</span>
            <select
              className="input"
              data-testid="ov-kind"
              value={ov.kind}
              onChange={(e) => {
                setOv({ ...ov, ...emptyOv, kind: e.target.value as ChangeForm });
                ovMsg.clear();
              }}
            >
              <option value="CANCEL">Cancel a class</option>
              <option value="SUBSTITUTE">Substitute teacher</option>
              <option value="TIME">Time change</option>
              <option value="SWAP">Swap two teachers&apos; classes</option>
              <option value="EXTRA">Extra one-off class</option>
            </select>
          </label>
          <label className="block">
            <span className="label">Date</span>
            <input
              className="input"
              type="date"
              required
              data-testid="ov-date"
              value={ov.date}
              onChange={(e) => setOv({ ...ov, ...emptyOv, kind: ov.kind, date: e.target.value })}
            />
          </label>
          {ov.kind !== 'EXTRA' && (
            <>
              <label className="block">
                <span className="label">{ov.kind === 'SWAP' ? 'Teacher 1' : 'Teacher'}</span>
                <select
                  className="input"
                  required
                  data-testid="ov-from-teacher"
                  value={ov.fromTeacherId}
                  onChange={(e) => setOv({ ...ov, fromTeacherId: e.target.value, slotId: '', teacherId: '', start: '', end: '' })}
                >
                  <option value="">{teachersThatDay.length ? 'Choose…' : 'No classes on that day'}</option>
                  {teachersThatDay.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.count} {t.count === 1 ? 'class' : 'classes'})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block sm:col-span-2 lg:col-span-1">
                <span className="label">{ov.kind === 'SWAP' ? "Teacher 1's class" : 'Class'}</span>
                <select
                  className="input"
                  required
                  data-testid="ov-class"
                  disabled={!ov.fromTeacherId}
                  value={ov.slotId}
                  onChange={(e) => {
                    const s = fromClasses.find((x) => x.id === e.target.value);
                    setOv({ ...ov, slotId: e.target.value, teacherId: '', start: s?.start ?? '', end: s?.end ?? '' });
                  }}
                >
                  <option value="">{ov.fromTeacherId ? 'Choose…' : 'Choose a teacher first'}</option>
                  {fromClasses.map((s) => (
                    <option key={s.id} value={s.id}>
                      {classOptionLabel(s)}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {ov.kind === 'SUBSTITUTE' && (
            <>
              <label className="block">
                <span className="label">Substitute teacher</span>
                <select className="input" required data-testid="ov-sub-teacher" value={ov.teacherId} onChange={(e) => setOv({ ...ov, teacherId: e.target.value })}>
                  <option value="">Choose…</option>
                  {teachers
                    .filter((t) => !t.disabled && t.id !== picked?.teacherId)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="block">
                <span className="label">Subject (optional)</span>
                <input className="input" value={ov.subject} placeholder={picked?.subject ?? ''} onChange={(e) => setOv({ ...ov, subject: e.target.value })} />
              </label>
              {picked && <p className="self-end pb-2 text-xs text-slate-400 sm:col-span-2">Same time: {picked.start}–{picked.end}.</p>}
            </>
          )}
          {ov.kind === 'TIME' && (
            <>
              <label className="block">
                <span className="label">New start</span>
                <input className="input" type="time" required data-testid="ov-start" value={ov.start} onChange={(e) => setOv({ ...ov, start: e.target.value })} />
              </label>
              <label className="block">
                <span className="label">New end</span>
                <input className="input" type="time" required data-testid="ov-end" value={ov.end} onChange={(e) => setOv({ ...ov, end: e.target.value })} />
              </label>
            </>
          )}
          {ov.kind === 'SWAP' && (
            <>
              <label className="block">
                <span className="label">Teacher 2</span>
                <select
                  className="input"
                  required
                  data-testid="ov-teacher2"
                  value={ov.teacher2Id}
                  onChange={(e) => setOv({ ...ov, teacher2Id: e.target.value, slotB: '' })}
                >
                  <option value="">Choose…</option>
                  {teachersThatDay
                    .filter((t) => t.id !== ov.fromTeacherId)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.count} {t.count === 1 ? 'class' : 'classes'})
                      </option>
                    ))}
                </select>
              </label>
              <label className="block sm:col-span-2 lg:col-span-1">
                <span className="label">Teacher 2&apos;s class</span>
                <select className="input" required data-testid="ov-class2" disabled={!ov.teacher2Id} value={ov.slotB} onChange={(e) => setOv({ ...ov, slotB: e.target.value })}>
                  <option value="">{ov.teacher2Id ? 'Choose…' : 'Choose Teacher 2 first'}</option>
                  {t2Classes.map((s) => (
                    <option key={s.id} value={s.id}>
                      {classOptionLabel(s)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-xs text-slate-400 sm:col-span-2 lg:col-span-4">Each class keeps its own time; the two teachers change places for that day.</p>
            </>
          )}
          {ov.kind === 'EXTRA' && (
            <>
              <label className="block">
                <span className="label">Teacher</span>
                <select className="input" value={ov.teacherId} required onChange={(e) => setOv({ ...ov, teacherId: e.target.value })}>
                  <option value="">Choose…</option>
                  {teachers.filter((t) => !t.disabled).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="label">Start</span>
                <input className="input" type="time" required value={ov.start} onChange={(e) => setOv({ ...ov, start: e.target.value })} />
              </label>
              <label className="block">
                <span className="label">End</span>
                <input className="input" type="time" required value={ov.end} onChange={(e) => setOv({ ...ov, end: e.target.value })} />
              </label>
              <label className="block">
                <span className="label">Subject</span>
                <input className="input" required value={ov.subject} onChange={(e) => setOv({ ...ov, subject: e.target.value })} />
              </label>
              <div className="block sm:col-span-2 lg:col-span-1">
                <span className="label">Campuses</span>
                <CampusesPicker
                  value={ov.campuses.length ? ov.campuses : [defaultCampus(gradeOptions)].filter(Boolean)}
                  onChange={(c) => setOv({ ...ov, campuses: c })}
                  options={gradeOptions}
                />
              </div>
              <label className="block">
                <span className="label">Grade</span>
                <GradeSelect required value={ov.grade} onChange={(g) => setOv({ ...ov, grade: g, divisions: g === ov.grade ? ov.divisions : '' })} options={gradeOptions} />
              </label>
              <div className="block sm:col-span-2 lg:col-span-1">
                <span className="label">Divisions</span>
                <DivisionsPicker grade={ov.grade} value={ov.divisions} onChange={(d) => setOv((o) => ({ ...o, divisions: d }))} options={gradeOptions} campuses={ov.campuses} />
              </div>
            </>
          )}
          {ov.kind !== 'CANCEL' && (
          <label className="block">
            <span className="label">Academic year</span>
            <select className="input" value={ovYear} onChange={(e) => setOvYear(e.target.value)} aria-label="Academic year for this change">
              {yearChoices.map((y) => (
                <option key={y} value={y}>
                  {y}
                  {y === currentYear ? ' (current)' : ''}
                </option>
              ))}
            </select>
          </label>
          )}
          <label className="block sm:col-span-2">
            <span className="label">Note (optional)</span>
            <input className="input" value={ov.note} onChange={(e) => setOv({ ...ov, note: e.target.value })} maxLength={200} />
          </label>
          <div className="sm:col-span-2 lg:col-span-4">
            <Button type="submit" data-testid="ov-save">
              {ov.kind === 'SWAP' ? 'Swap classes' : 'Save change'}
            </Button>
            <FormMessage msg={ovMsg.msg} onClose={ovMsg.clear} testId="ov-msg" />
          </div>
        </form>

        <h3 className="mb-2 mt-8 text-sm font-semibold text-slate-300">Upcoming changes</h3>
        {!changes.sorted.length ? (
          <p className="text-sm text-slate-500">None.</p>
        ) : (
          <div className="tt-scroll tt-scroll-sm">
            <table className="w-full min-w-[640px] text-sm" data-testid="changes">
              <thead className="tt-sticky">
                <tr>
                  <SortHeader label="Date" sortKey="date" sort={changes.sort} onSort={changes.onSort} />
                  <SortHeader label="Time" sortKey="time" sort={changes.sort} onSort={changes.onSort} />
                  <SortHeader label="Change" sortKey="kind" sort={changes.sort} onSort={changes.onSort} />
                  <SortHeader label="Class" sortKey="class" sort={changes.sort} onSort={changes.onSort} />
                  <SortHeader label="Campus" sortKey="campus" sort={changes.sort} onSort={changes.onSort} />
                  <th scope="col" className="px-2 py-2">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {changes.sorted.map((item) => {
                  const o = changeRow(item);
                  const swap = item.type === 'swap';
                  return (
                    <tr key={item.id} data-testid="change-row" data-kind={swap ? 'swap' : o.kind}>
                      <td className="whitespace-nowrap px-2 py-1.5 text-slate-300">{formatDate(o.date)}</td>
                      <td className="whitespace-nowrap px-2 py-1.5 font-mono text-slate-300">
                        {swap
                          ? item.rows.map((r) => r.start ?? (r.slotLabel?.match(/\d\d:\d\d–\d\d:\d\d/)?.[0] ?? '')).join(' / ')
                          : o.start
                            ? `${o.start}–${o.end ?? ''}`
                            : (o.slotLabel?.match(/\d\d:\d\d–\d\d:\d\d/)?.[0] ?? '')}
                      </td>
                      <td className="px-2 py-1.5">
                        <Badge tone={swap ? 'brand' : o.kind === 'CANCEL' ? 'danger' : o.kind === 'EXTRA' ? 'success' : 'warning'}>{changeKindLabel(o, swap)}</Badge>
                      </td>
                      <td className="px-2 py-1.5 text-slate-300">
                        {swap ? (
                          item.rows.map((r) => (
                            <span key={r.id} className="block">
                              {r.slotLabel} → <span className="text-white">{r.teacherName}</span>
                            </span>
                          ))
                        ) : (
                          <>
                            {o.slotLabel ?? `${o.subject} · ${o.audience}`}
                            {o.kind === 'EXTRA' && o.teacherName ? ` · ${o.teacherName}` : ''}
                            {o.kind === 'MODIFY' && o.teacherName && o.teacherId !== o.originalTeacherId
                              ? ` · substitute: ${o.originalTeacherName ?? 'teacher'} → ${o.teacherName}`
                              : ''}
                            {o.kind === 'MODIFY' && o.subject ? ` · ${o.subject}` : ''}
                            {o.mergedInto ? ` · merged into ${o.mergedInto}` : ''}
                          </>
                        )}
                        {o.note && <span className="ml-2 text-slate-500">({o.note})</span>}
                      </td>
                      <td className="px-2 py-1.5 text-slate-300">{o.sortCampus ?? ''}</td>
                      <td className="px-2 py-1.5 text-right">
                        <button
                          type="button"
                          className="min-h-[28px] rounded px-2 text-xs text-red-300 hover:bg-white/5 hover:underline"
                          data-testid="change-remove"
                          onClick={() => void removeChange(item)}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
