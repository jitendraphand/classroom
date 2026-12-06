'use client';

import { useCallback, useEffect, useState } from 'react';
import { AdminShell } from '@/components/admin/AdminShell';
import { invalidateGradeOptions } from '@/components/admin/GradePickers';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { api } from '@/lib/clientFetch';
import { cn } from '@/lib/cn';
import { displayDivision } from '@/lib/grades';
import { naturalCompare } from '@/lib/naturalSort';
import { MAX_CODES, MAX_EXTRA_CODES } from '@/lib/codeChangeLogic';
import { FormMessage, useFormMessage } from '@/components/admin/FormMessage';

type Division = { id: string; name: string; label: string; active: boolean; usageCount: number; campuses?: string[]; aliases?: string[] };
type Grade = { id: string; name: string; label: string; sortOrder: number; active: boolean; usageCount: number; divisions: Division[]; aliases?: string[] };
type Unrecognised = { grade: string; division: string; count: number; gradeKnown: boolean };
type Data = { grades: Grade[]; unrecognised: Unrecognised[] };
type Campus = { id: string; name: string; label: string; active: boolean; usageCount: number; aliases?: string[] };
/** What "Change code" is open for. */
type CodeTarget = { kind: 'campus' | 'grade' | 'division'; id: string; name: string; label: string; title: string; aliases: string[] };
type CampusData = { campuses: Campus[]; unrecognised: { campus: string; count: number }[] };

export default function AdminGradesPage() {
  return (
    <AdminShell title="Campuses, grades & divisions">
      <GradesPanel />
    </AdminShell>
  );
}

function GradesPanel() {
  const [data, setData] = useState<Data | null>(null);
  /** Loading problems only; changes report under their own section (Dec 6, #120). */
  const [error, setError] = useState('');
  const topMsg = useFormMessage();
  const campusMsg = useFormMessage();
  const gradeMsg = useFormMessage();
  const msgFor = (path: string) => (path.includes('/recognise') ? topMsg : path.includes('/campuses') ? campusMsg : gradeMsg);
  const [busy, setBusy] = useState(false);
  const [newGrade, setNewGrade] = useState({ label: '', divisions: '' });
  const [campusData, setCampusData] = useState<CampusData | null>(null);
  const [newCampus, setNewCampus] = useState('');
  const [confirm, confirmDialog] = useConfirm();
  const [codeTarget, setCodeTarget] = useState<CodeTarget | null>(null);

  const load = useCallback(async () => {
    const [g, c] = await Promise.all([api<Data>('/api/admin/grades'), api<CampusData>('/api/admin/campuses')]);
    if (g.ok) setData(g.data);
    else setError(g.data.error || 'Could not load grades');
    if (c.ok) setCampusData(c.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Run a change; on "in use" (409 + suggest deactivate) offer to deactivate instead. */
  async function run(path: string, opts: { method?: string; body?: unknown }, ok: string, deactivate?: () => Promise<unknown>) {
    const msg$ = msgFor(path);
    topMsg.clear();
    campusMsg.clear();
    gradeMsg.clear();
    setBusy(true);
    const r = await api<{ suggest?: string }>(path, opts);
    setBusy(false);
    if (!r.ok) {
      const msg = r.data.error || 'Something went wrong';
      if (
        r.data.suggest === 'deactivate' &&
        deactivate &&
        (await confirm({ title: 'Deactivate it instead?', body: msg, confirmLabel: 'Deactivate', tone: 'primary' }))
      ) {
        await deactivate();
        return true;
      }
      msg$.error(msg);
      return false;
    }
    invalidateGradeOptions();
    if (ok) msg$.ok(ok);
    void load();
    return true;
  }

  const patchGrade = (g: Grade, body: Record<string, unknown>, ok = 'Saved.') =>
    run(`/api/admin/grades/${g.id}`, { method: 'PATCH', body }, ok);
  const patchDivision = (d: Division, body: Record<string, unknown>, ok = 'Saved.') =>
    run(`/api/admin/divisions/${d.id}`, { method: 'PATCH', body }, ok);

  async function addGrade(e: React.FormEvent) {
    e.preventDefault();
    if (await run('/api/admin/grades', { body: newGrade }, `Grade ${newGrade.label} added.`)) setNewGrade({ label: '', divisions: '' });
  }

  async function move(index: number, dir: -1 | 1) {
    if (!data) return;
    const ids = data.grades.map((g) => g.id);
    const j = index + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j]!, ids[index]!];
    await run('/api/admin/grades/reorder', { body: { ids } }, '');
  }

  async function recognise(u: Unrecognised) {
    await run('/api/admin/grades/recognise', { body: { grade: u.grade, division: u.division } }, `Added ${u.grade}-${displayDivision(u.division)}.`);
  }

  const grades = data?.grades ?? [];
  // Natural order (Dec 6, #120): "Campus 2" before "Campus 10".
  const campuses = [...(campusData?.campuses ?? [])].sort((a, b) => naturalCompare(a.label, b.label) || naturalCompare(a.name, b.name));
  const activeCampuses = campuses.filter((c) => c.active);
  // Dec 3: divisions belong to a campus. Flag active divisions not set yet (only matters with 2+ campuses).
  const unsetCount =
    activeCampuses.length > 1 ? grades.reduce((n, g) => n + g.divisions.filter((d) => d.active && !d.campuses?.length).length, 0) : 0;
  const patchCampus = (c: Campus, body: Record<string, unknown>, ok = 'Saved.') =>
    run(`/api/admin/campuses/${c.id}`, { method: 'PATCH', body }, ok);

  return (
    <div className="space-y-6">
      {confirmDialog}
      {codeTarget && (
        <ChangeCodeDialog
          target={codeTarget}
          onClose={() => setCodeTarget(null)}
          onExtraChanged={(aliases, msg) => {
            setCodeTarget((t) => (t ? { ...t, aliases } : t));
            (codeTarget.kind === 'campus' ? campusMsg : gradeMsg).ok(msg);
            invalidateGradeOptions();
            void load();
          }}
          onDone={(msg) => {
            setCodeTarget(null);
            (codeTarget.kind === 'campus' ? campusMsg : gradeMsg).ok(msg);
            invalidateGradeOptions();
            void load();
          }}
        />
      )}
      {error && (
        <p className="whitespace-pre-line rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm text-danger-fg" role="alert">
          {error}
        </p>
      )}
      <FormMessage msg={topMsg.msg} onClose={topMsg.clear} />

      {!!data?.unrecognised.length && (
        <Card className="border-amber-400/30">
          <CardHeader
            title="Unrecognised grade/divisions seen from the school app"
            subtitle="Students joined with these, so they were saved but no class can be scheduled for them until the entry exists here. Add the ones that are real; ignore typos (fix them in the school app)."
          />
          <ul className="divide-y divide-white/5 text-sm">
            {data.unrecognised.map((u) => (
              <li key={`${u.grade}|${u.division}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-medium text-white">
                    {u.grade}-{displayDivision(u.division)}
                  </span>{' '}
                  <span className="text-slate-400">
                    · {u.count} student{u.count === 1 ? '' : 's'}
                    {u.gradeKnown ? '' : ' · new grade'}
                  </span>
                </span>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void recognise(u)}>
                  Add {u.gradeKnown ? 'division' : 'grade + division'}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <NameVsCode />

      <Card padding={false}>
        <div className="p-5 sm:p-6">
          <h2 className="font-display text-lg font-semibold">Campuses {campusData ? `(${campuses.length})` : ''}</h2>
          <p className="mt-1 text-xs text-slate-400">
            Students are matched to their classes by campus, grade and division, as the school app sends them (case and spaces do not
            matter). A school-app link without a campus works only while exactly one campus is active.
          </p>
          <form
            className="mt-3 flex flex-wrap gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (newCampus.trim() && (await run('/api/admin/campuses', { body: { label: newCampus } }, `Campus ${newCampus} added.`))) setNewCampus('');
            }}
          >
            <input className="input w-56" maxLength={32} value={newCampus} onChange={(e) => setNewCampus(e.target.value)} placeholder="CC, North" aria-label="New campus" />
            <Button type="submit" disabled={busy || !newCampus.trim()}>
              Add campus
            </Button>
          </form>
          <FormMessage msg={campusMsg.msg} onClose={campusMsg.clear} testId="campus-msg" />
        </div>
        {!!campusData?.unrecognised.length && (
          <div className="border-t border-amber-400/20 px-5 py-3 text-sm sm:px-6">
            <p className="mb-2 text-xs text-amber-200">Unrecognised campuses seen from the school app:</p>
            <div className="flex flex-wrap gap-2">
              {campusData.unrecognised.map((u) => (
                <Button key={u.campus} size="sm" variant="secondary" disabled={busy} onClick={() => void run('/api/admin/campuses', { body: { label: u.campus } }, `Campus ${u.campus} added.`)}>
                  Add {u.campus} ({u.count})
                </Button>
              ))}
            </div>
          </div>
        )}
        {campusData && campuses.length === 0 ? (
          <p className="px-6 pb-6 text-sm text-slate-400">No campuses yet. Until one is added, campus fields accept free text.</p>
        ) : (
          <ul className="divide-y divide-white/5" aria-label="Campuses">
            {campuses.map((c) => (
              <CampusRow
                key={c.id}
                c={c}
                busy={busy}
                onRename={(label) => patchCampus(c, { label }, 'Campus renamed.')}
                onChangeCode={() => setCodeTarget({ kind: 'campus', id: c.id, name: c.name, label: c.label, title: `campus ${c.label}`, aliases: c.aliases ?? [] })}
                onToggle={() => void patchCampus(c, { active: !c.active }, c.active ? `Campus ${c.name} deactivated.` : `Campus ${c.name} activated.`)}
                onDelete={async () => {
                  if (!(await confirm({ title: `Delete campus ${c.label}?`, confirmLabel: 'Delete campus' }))) return;
                  void run(`/api/admin/campuses/${c.id}`, { method: 'DELETE' }, `Campus ${c.name} deleted.`, () =>
                    patchCampus(c, { active: false }, `Campus ${c.name} deactivated.`)
                  );
                }}
              />
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Add grade"
          subtitle="Grades fill every grade/division dropdown (timetable, teachers, reports, students, ad-hoc classes). Each division is set to the campuses that have it (📍 on the division), so a campus shows only its own divisions. Case and spaces do not matter: 'mahaveer' and 'Mahaveer' are the same division."
        />
        <form onSubmit={addGrade} className="grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
          <label className="block">
            <span className="label">Grade</span>
            <input className="input" required maxLength={32} value={newGrade.label} onChange={(e) => setNewGrade({ ...newGrade, label: e.target.value })} placeholder="7, KG, XII" />
          </label>
          <label className="block">
            <span className="label">Divisions (optional)</span>
            <input className="input" value={newGrade.divisions} onChange={(e) => setNewGrade({ ...newGrade, divisions: e.target.value })} placeholder="A, B, C or Mahaveer, Shivaji" />
          </label>
          <Button type="submit" disabled={busy}>
            Add grade
          </Button>
        </form>
        <FormMessage msg={gradeMsg.msg} onClose={gradeMsg.clear} testId="grade-msg" />
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-white/5 pt-4 text-xs text-slate-400">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run('/api/admin/grades/sync', { method: 'POST' }, 'Synced from existing data.')}>
            Sync from existing data
          </Button>
          Adds any campus, grade or division already used by teachers, the timetable, students or past classes.
        </div>
      </Card>

      <Card padding={false}>
        <div className="p-5 sm:p-6">
          <h2 className="font-display text-lg font-semibold">Grades {data ? `(${grades.length})` : ''}</h2>
          {unsetCount > 0 && (
            <p className="mt-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100" data-testid="division-campus-unset">
              {unsetCount} division{unsetCount === 1 ? ' has' : 's have'} no campus set yet, so {unsetCount === 1 ? 'it shows' : 'they show'} on every
              campus. Press 📍 on each one marked &ldquo;campus?&rdquo; and pick its campus.
            </p>
          )}
          <p className="mt-1 text-xs text-slate-400">
            Deactivated entries disappear from dropdowns; existing classes, students and reports keep them. Entries in use cannot be deleted
            (deactivate them instead). Edit name (✎ on a division) changes only what people see; Codes (# on a division) changes what links
            and records use. See &ldquo;Display name and code&rdquo; above.
          </p>
        </div>
        {!data ? (
          <p className="px-6 pb-6 text-sm text-slate-400">Loading…</p>
        ) : !grades.length ? (
          <p className="px-6 pb-6 text-sm text-slate-400">No grades yet. Add one above, or sync from existing data. Until then grade/division fields accept free text.</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {grades.map((g, i) => (
              <GradeRow
                key={g.id}
                g={g}
                first={i === 0}
                last={i === grades.length - 1}
                busy={busy}
                onMove={(dir) => void move(i, dir)}
                onRename={(label) => patchGrade(g, { label }, 'Grade renamed.')}
                onChangeCode={() => setCodeTarget({ kind: 'grade', id: g.id, name: g.name, label: g.label, title: `grade ${g.label}`, aliases: g.aliases ?? [] })}
                onChangeDivisionCode={(d) =>
                  setCodeTarget({ kind: 'division', id: d.id, name: d.name, label: d.label, title: `division ${g.name}-${d.label}`, aliases: d.aliases ?? [] })
                }
                onToggle={() => void patchGrade(g, { active: !g.active }, g.active ? `Grade ${g.name} deactivated.` : `Grade ${g.name} activated.`)}
                onDelete={async () => {
                  const title = `Delete grade ${g.label}${g.divisions.length ? ` and its ${g.divisions.length} division(s)` : ''}?`;
                  if (!(await confirm({ title, confirmLabel: 'Delete grade' }))) return;
                  void run(`/api/admin/grades/${g.id}`, { method: 'DELETE' }, `Grade ${g.name} deleted.`, () =>
                    patchGrade(g, { active: false }, `Grade ${g.name} deactivated.`)
                  );
                }}
                campuses={activeCampuses}
                onAddDivision={(name, cs) => run(`/api/admin/grades/${g.id}/divisions`, { body: { name, campuses: cs } }, 'Division added.')}
                onSetDivisionCampuses={(d, cs) => patchDivision(d, { campuses: cs }, 'Division campuses saved.')}
                onRenameDivision={(d, label) => patchDivision(d, { label }, 'Division renamed.')}
                onToggleDivision={(d) => void patchDivision(d, { active: !d.active }, d.active ? 'Division deactivated.' : 'Division activated.')}
                onDeleteDivision={async (d) => {
                  if (!(await confirm({ title: `Delete division ${g.name}-${d.label}?`, confirmLabel: 'Delete division' }))) return;
                  void run(`/api/admin/divisions/${d.id}`, { method: 'DELETE' }, 'Division deleted.', () =>
                    patchDivision(d, { active: false }, 'Division deactivated.')
                  );
                }}
              />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function GradeRow(props: {
  g: Grade;
  first: boolean;
  last: boolean;
  busy: boolean;
  onMove: (dir: -1 | 1) => void;
  onRename: (label: string) => Promise<boolean>;
  onChangeCode: () => void;
  onChangeDivisionCode: (d: Division) => void;
  onToggle: () => void;
  onDelete: () => void;
  campuses: Campus[];
  onAddDivision: (name: string, campuses: string[]) => Promise<boolean>;
  onSetDivisionCampuses: (d: Division, campuses: string[]) => Promise<boolean>;
  onRenameDivision: (d: Division, label: string) => Promise<boolean>;
  onToggleDivision: (d: Division) => void;
  onDeleteDivision: (d: Division) => void;
}) {
  const { g, busy } = props;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newDiv, setNewDiv] = useState('');
  const [divEdit, setDivEdit] = useState<{ id: string; label: string } | null>(null);
  const [campusEdit, setCampusEdit] = useState<{ id: string; campuses: string[] } | null>(null);
  const [newDivCampuses, setNewDivCampuses] = useState<string[]>([]);
  const multiCampus = props.campuses.length > 1;
  const campusLabel = (name: string) => props.campuses.find((c) => c.name === name)?.label ?? name;

  return (
    <li className={cn('px-5 py-4 sm:px-6', !g.active && 'opacity-60')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="flex flex-col">
            <button type="button" className="chip-icon-btn disabled:opacity-30" disabled={props.first || busy} onClick={() => props.onMove(-1)} aria-label={`Move ${g.label} up`}>
              ▲
            </button>
            <button type="button" className="chip-icon-btn disabled:opacity-30" disabled={props.last || busy} onClick={() => props.onMove(1)} aria-label={`Move ${g.label} down`}>
              ▼
            </button>
          </div>
          {renaming !== null ? (
            <form
              className="flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await props.onRename(renaming)) setRenaming(null);
              }}
            >
              <input className="input w-40" value={renaming} maxLength={32} onChange={(e) => setRenaming(e.target.value)} aria-label="Grade label" autoFocus />
              <Button type="submit" size="sm">
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>
                Cancel
              </Button>
            </form>
          ) : (
            <p className="font-display text-lg font-semibold text-white">
              {g.label}
              <CodesTag name={g.name} aliases={g.aliases} />
            </p>
          )}
          {!g.active && <Badge tone="warning">Inactive</Badge>}
          <span className="text-xs text-slate-400">{g.usageCount ? `${g.usageCount} in use` : 'not used'}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => setRenaming(g.label)} title="Changes only what people see; nothing moves">
            Edit name
          </Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={props.onChangeCode} data-testid="grade-change-code" title="Main and extra codes used by links and records">
            Codes
          </Button>
          <Button size="sm" variant={g.active ? 'warning' : 'secondary'} disabled={busy} onClick={props.onToggle}>
            {g.active ? 'Deactivate' : 'Activate'}
          </Button>
          {g.usageCount ? (
            <span className="self-center text-xs text-slate-400">In use, deactivate instead</span>
          ) : (
            <Button size="sm" variant="dangerSoft" disabled={busy} onClick={props.onDelete}>
              Delete
            </Button>
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 pl-6">
        {g.divisions.map((d) =>
          campusEdit?.id === d.id ? (
            <form
              key={d.id}
              className="flex flex-wrap items-center gap-1 rounded-lg border border-brand-400/30 p-1"
              data-testid="division-campus-edit"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await props.onSetDivisionCampuses(d, campusEdit.campuses)) setCampusEdit(null);
              }}
            >
              <span className="px-1 text-xs text-slate-300">{d.label} on:</span>
              <CampusChips campuses={props.campuses} value={campusEdit.campuses} onChange={(cs) => setCampusEdit({ id: d.id, campuses: cs })} />
              <Button type="submit" size="sm" disabled={busy}>
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCampusEdit(null)}>
                ×
              </Button>
            </form>
          ) : divEdit?.id === d.id ? (
            <form
              key={d.id}
              className="flex gap-1"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await props.onRenameDivision(d, divEdit.label)) setDivEdit(null);
              }}
            >
              <input className="input w-32 py-1 text-xs" value={divEdit.label} maxLength={32} onChange={(e) => setDivEdit({ id: d.id, label: e.target.value })} aria-label="Division label" autoFocus />
              <Button type="submit" size="sm">
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDivEdit(null)}>
                ×
              </Button>
            </form>
          ) : (
            <span
              key={d.id}
              className={cn(
                'inline-flex items-center gap-0.5 rounded-lg border py-0.5 pl-2 pr-0.5 text-xs',
                d.active ? 'border-white/15 text-slate-200' : 'border-amber-400/30 text-amber-200/80 line-through decoration-amber-400/40'
              )}
              title={`Code ${d.name}${d.aliases?.length ? ` · also ${d.aliases.join(', ')}` : ''} · ${d.usageCount ? `${d.usageCount} in use` : 'not used'}${
                d.active ? '' : ' · inactive'
              }`}
            >
              {d.label}
              {(d.label !== d.name || !!d.aliases?.length) && (
                <span className="ml-1 font-mono text-2xs text-slate-400" data-testid="division-codes">
                  {d.name}
                  {d.aliases?.length ? ` · also ${d.aliases.join(', ')}` : ''}
                </span>
              )}
              {d.usageCount > 0 && <span className="mr-1 text-slate-400">·{d.usageCount}</span>}
              {multiCampus &&
                (d.campuses?.length ? (
                  <span className="mr-1 text-2xs text-sky-200" data-testid="division-campuses">
                    {d.campuses.map(campusLabel).join(', ')}
                  </span>
                ) : (
                  <span className="mr-1 rounded bg-amber-500/20 px-1 text-2xs text-amber-200" title="No campus set: shows on every campus" data-testid="division-campus-missing">
                    campus?
                  </span>
                ))}
              {multiCampus && (
                <button
                  type="button"
                  className="chip-icon-btn"
                  onClick={() => setCampusEdit({ id: d.id, campuses: d.campuses ?? [] })}
                  aria-label={`Campuses of ${d.label}`}
                  title="Campuses that have this division"
                >
                  📍
                </button>
              )}
              <button type="button" className="chip-icon-btn" onClick={() => setDivEdit({ id: d.id, label: d.label })} aria-label={`Edit name of ${d.label}`} title="Edit name (nothing moves)">
                ✎
              </button>
              <button
                type="button"
                className="chip-icon-btn"
                onClick={() => props.onChangeDivisionCode(d)}
                aria-label={`Codes of ${d.label}`}
                title="Codes: main and extra codes used by links and records"
                data-testid="division-change-code"
              >
                #
              </button>
              <button type="button" className="chip-icon-btn hover:text-amber-200" onClick={() => props.onToggleDivision(d)} aria-label={`${d.active ? 'Deactivate' : 'Activate'} ${d.label}`} title={d.active ? 'Deactivate' : 'Activate'}>
                {d.active ? '⏸' : '▶'}
              </button>
              {d.usageCount === 0 && (
                <button type="button" className="chip-icon-btn hover:text-red-300" onClick={() => props.onDeleteDivision(d)} aria-label={`Delete ${d.label}`} title="Delete">
                  ×
                </button>
              )}
            </span>
          )
        )}
        {!g.divisions.length && <span className="text-xs text-slate-500">No divisions yet.</span>}
        <form
          className="flex gap-1"
          onSubmit={async (e) => {
            e.preventDefault();
            if (newDiv.trim() && (await props.onAddDivision(newDiv, newDivCampuses))) setNewDiv('');
          }}
        >
          <input className="input w-36 py-1 text-xs" value={newDiv} onChange={(e) => setNewDiv(e.target.value)} placeholder="Add division(s)" aria-label={`Add division to grade ${g.label}`} />
          {multiCampus && newDiv.trim() && <CampusChips campuses={props.campuses} value={newDivCampuses} onChange={setNewDivCampuses} />}
          <Button type="submit" size="sm" variant="secondary" disabled={busy || !newDiv.trim()}>
            Add
          </Button>
        </form>
      </div>
    </li>
  );
}

/** Toggle chips for the campuses that have a division. */
function CampusChips({ campuses, value, onChange }: { campuses: Campus[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <span className="inline-flex flex-wrap gap-1" role="group" aria-label="Campuses">
      {campuses.map((c) => {
        const on = value.includes(c.name);
        return (
          <button
            key={c.name}
            type="button"
            aria-pressed={on}
            className={cn(
              'rounded-md border px-1.5 py-0.5 text-2xs',
              on ? 'border-brand-400/60 bg-brand-500/25 text-white' : 'border-white/10 text-slate-400 hover:text-white'
            )}
            onClick={() => onChange(on ? value.filter((x) => x !== c.name) : [...value, c.name])}
          >
            {c.label || c.name}
          </button>
        );
      })}
    </span>
  );
}

function CampusRow(props: {
  c: Campus;
  busy: boolean;
  onRename: (label: string) => Promise<boolean>;
  onChangeCode: () => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const { c, busy } = props;
  const [renaming, setRenaming] = useState<string | null>(null);
  return (
    <li className={cn('flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-6', !c.active && 'opacity-60')}>
      <div className="flex items-center gap-2">
        {renaming !== null ? (
          <form
            className="flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await props.onRename(renaming)) setRenaming(null);
            }}
          >
            <input className="input w-48" value={renaming} maxLength={32} onChange={(e) => setRenaming(e.target.value)} aria-label="Campus label" autoFocus />
            <Button type="submit" size="sm">
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>
              Cancel
            </Button>
          </form>
        ) : (
          <p className="font-medium text-white">
            {c.label}
            <CodesTag name={c.name} aliases={c.aliases} />
          </p>
        )}
        {!c.active && <Badge tone="warning">Inactive</Badge>}
        <span className="text-xs text-slate-400">{c.usageCount ? `${c.usageCount} in use` : 'not used'}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => setRenaming(c.label)} title="Changes only what people see; nothing moves">
          Edit name
        </Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={props.onChangeCode} data-testid="campus-change-code" title="Main and extra codes used by links and records">
          Codes
        </Button>
        <Button size="sm" variant={c.active ? 'warning' : 'secondary'} disabled={busy} onClick={props.onToggle}>
          {c.active ? 'Deactivate' : 'Activate'}
        </Button>
        {c.usageCount ? (
          <span className="self-center text-xs text-slate-400">In use, deactivate instead</span>
        ) : (
          <Button size="sm" variant="dangerSoft" disabled={busy} onClick={props.onDelete}>
            Delete
          </Button>
        )}
      </div>
    </li>
  );
}

/** "code VI · also 6" next to a display name: the two are never confused. */
function CodesTag({ name, aliases }: { name: string; aliases?: string[] }) {
  return (
    <span className="ml-2 inline-flex items-center gap-1 align-middle text-xs font-normal text-slate-400" data-testid="codes-tag">
      <span className="rounded border border-white/15 px-1.5 py-0.5 font-mono text-slate-200">code {name}</span>
      {!!aliases?.length && <span>also {aliases.join(', ')}</span>}
    </span>
  );
}

/** Dec 6: what a display name is, what a code is, and what changing each does. */
function NameVsCode() {
  return (
    <Card>
      <h2 className="font-display text-lg font-semibold">Display name and code</h2>
      <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2" data-testid="name-vs-code">
        <div className="rounded-xl border border-white/10 bg-white/5 p-3">
          <p className="font-medium text-white">Display name (e.g. &ldquo;Grade 6&rdquo;)</p>
          <p className="mt-1 text-slate-300">What people read: dropdowns, the timetable, class titles, the join form and reports.</p>
          <p className="mt-2 text-xs text-slate-400">
            <b className="text-slate-200">Edit name</b>: shows everywhere at once. Nothing moves and every link keeps working. The join form
            also accepts the display name.
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-white/5 p-3">
          <p className="font-medium text-white">
            Code (e.g. <span className="font-mono">code VI</span> &middot; also 6)
          </p>
          <p className="mt-1 text-slate-300">
            What the school app sends in join links, and what students, teacher assignments, the timetable and class history are stored
            under. Up to {MAX_CODES} codes each: one <b>main</b> code and up to {MAX_EXTRA_CODES} <b>extra</b> codes.
          </p>
          <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-slate-400">
            <li>
              <b className="text-slate-200">Change main code</b>: moves all records to the new code in one step. The old code becomes an extra
              code, so links that still send it keep working.
            </li>
            <li>
              <b className="text-slate-200">Add extra code</b>: links and join forms that send it land in this class. Nothing moves.
            </li>
            <li>
              <b className="text-slate-200">Remove extra code</b>: links that still send it no longer find this class.
            </li>
          </ul>
        </div>
      </div>
    </Card>
  );
}

type CodePreview = { from: string; to: string; summary: string; applied: boolean };

/**
 * Codes (Dec 4 #110, Dec 6): the main code and up to two extra codes. Change
 * the main code (a dry run on the server shows what moves, then confirm),
 * make an extra code the main one, add or remove an extra code.
 */
function ChangeCodeDialog({
  target,
  onClose,
  onDone,
  onExtraChanged,
}: {
  target: CodeTarget;
  onClose: () => void;
  onDone: (msg: string) => void;
  onExtraChanged: (aliases: string[], msg: string) => void;
}) {
  const [code, setCode] = useState('');
  const [extra, setExtra] = useState('');
  const [preview, setPreview] = useState<CodePreview | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const aliases = target.aliases;
  const full = aliases.length >= MAX_EXTRA_CODES;
  const send = async (apply: boolean, to = code) => {
    setBusy(true);
    setError('');
    const r = await api<CodePreview & { error?: string }>('/api/admin/code-change', {
      body: { kind: target.kind, id: target.id, code: to, apply },
    });
    setBusy(false);
    if (!r.ok) {
      setPreview(null);
      setError(r.data.error || 'Could not change the code');
      return;
    }
    if (apply) onDone(`Main code changed from ${r.data.from} to ${r.data.to}: moved ${r.data.summary}. ${r.data.from} stays as an extra code, so links with it keep working.`);
    else {
      setCode(to);
      setPreview(r.data);
    }
  };
  const sendExtra = async (action: 'add' | 'remove', value: string) => {
    setBusy(true);
    setError('');
    const r = await api<{ aliases: string[]; error?: string }>('/api/admin/code-change', {
      body: { kind: target.kind, id: target.id, code: value, extra: action },
    });
    setBusy(false);
    setRemoving(null);
    if (!r.ok) {
      setError(r.data.error || 'Could not save the code');
      return;
    }
    if (action === 'add') setExtra('');
    const v = action === 'add' ? (r.data.aliases.find((x) => !aliases.includes(x)) ?? value.trim()) : value;
    onExtraChanged(
      r.data.aliases,
      action === 'add' ? `Extra code ${v} added to ${target.title}. Links with ${v} now land in this class.` : `Extra code ${v} removed from ${target.title}.`
    );
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4" role="presentation" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="change-code-title"
        data-testid="change-code-dialog"
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-white/10 bg-ink-900 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="change-code-title" className="font-display text-lg font-semibold text-white">
          Codes of {target.title}
        </h3>
        <p className="mt-1 text-xs text-slate-400">
          Display name <b className="text-slate-200">{target.label}</b> is not a code (use Edit name for it). {aliases.length + 1} of {MAX_CODES} codes in use.
        </p>

        <ul className="mt-3 space-y-1.5" data-testid="codes-list">
          <li className="flex items-center justify-between rounded-lg border border-brand-400/30 bg-brand-500/10 px-3 py-1.5 text-sm">
            <span>
              <span className="font-mono text-white">{target.name}</span> <span className="text-xs text-slate-400">main · records are stored under it</span>
            </span>
          </li>
          {aliases.map((a) => (
            <li key={a} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 px-3 py-1.5 text-sm" data-testid="extra-code">
              <span>
                <span className="font-mono text-slate-200">{a}</span> <span className="text-xs text-slate-400">extra · links only</span>
              </span>
              {removing === a ? (
                <span className="flex items-center gap-1 text-xs text-amber-200">
                  Links with {a} will stop working.
                  <Button size="sm" variant="dangerSoft" disabled={busy} onClick={() => void sendExtra('remove', a)} data-testid="extra-code-remove-confirm">
                    Remove
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(null)}>
                    Keep
                  </Button>
                </span>
              ) : (
                <span className="flex gap-1">
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void send(false, a)} data-testid="extra-code-make-main">
                    Make main
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(a)} data-testid="extra-code-remove">
                    Remove
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>

        <p className="mt-4 text-sm font-medium text-white">Change main code</p>
        <p className="text-xs text-slate-400">
          Students, teacher assignments, the timetable and class history move to the new code in one step. {target.name} becomes an extra code. The display name stays {target.label}.
        </p>
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim()) void send(false);
          }}
        >
          <input
            className="input flex-1"
            value={code}
            maxLength={32}
            autoFocus
            onChange={(e) => {
              setCode(e.target.value);
              setPreview(null);
            }}
            placeholder="New main code"
            aria-label="New code"
          />
          <Button type="submit" variant="secondary" disabled={busy || !code.trim()}>
            Preview
          </Button>
        </form>
        {preview && (
          <div className="mt-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-slate-200" data-testid="change-code-preview">
            {preview.from} → {preview.to} moves {preview.summary}.
            <div className="mt-2 flex justify-end">
              <Button size="sm" disabled={busy} onClick={() => void send(true, preview.to)} data-testid="change-code-apply">
                Change main code
              </Button>
            </div>
          </div>
        )}

        <p className="mt-4 text-sm font-medium text-white">Add extra code</p>
        {full ? (
          <p className="text-xs text-slate-400" data-testid="extra-code-full">
            All {MAX_CODES} codes are in use. Remove an extra code to add another.
          </p>
        ) : (
          <form
            className="mt-1 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (extra.trim()) void sendExtra('add', extra);
            }}
          >
            <input
              className="input flex-1"
              value={extra}
              maxLength={32}
              onChange={(e) => setExtra(e.target.value)}
              placeholder="e.g. a code the school app also sends"
              aria-label="Extra code"
            />
            <Button type="submit" variant="secondary" disabled={busy || !extra.trim()} data-testid="extra-code-add">
              Add
            </Button>
          </form>
        )}

        {error && (
          <p className="mt-3 text-sm text-danger-fg" role="alert">
            {error}
          </p>
        )}
        <div className="mt-4 flex justify-end">
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
