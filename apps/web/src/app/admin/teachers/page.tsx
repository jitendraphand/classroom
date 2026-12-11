'use client';

import { useCallback, useEffect, useState } from 'react';
import { AdminShell, SecretOnce } from '@/components/admin/AdminShell';
import { AssignmentsPicker, useGradeOptions } from '@/components/admin/GradePickers';
import { LiveNowBanner } from '@/components/admin/LiveNowBanner';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { ConfirmDialog, useConfirm } from '@/components/ui/ConfirmDialog';
import { api } from '@/lib/clientFetch';
import { useAdminPrivileges } from '@/components/admin/useAdminPrivileges';
import { FormMessage, useFormMessage } from '@/components/admin/FormMessage';
import { SortButtons, useSortedRows } from '@/components/admin/SortHeader';
import { naturalCompare } from '@/lib/naturalSort';

type TeacherKey = 'campus' | 'name' | 'grade' | 'email';
const TEACHER_DEFAULT_SORT: TeacherKey[] = ['campus', 'name', 'grade'];
/** First campus / grade the teacher is assigned (natural order). */
function firstAssigned(t: { assignmentsText: string }, part: 'campus' | 'grade'): string {
  const list = t.assignmentsText
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const [campus = '', rest = ''] = x.split('@');
      return part === 'campus' ? campus : rest;
    })
    .sort(naturalCompare);
  return list[0] ?? '';
}
function teacherSortValue(t: Teacher, key: TeacherKey) {
  if (key === 'name') return t.name;
  if (key === 'email') return t.email;
  return firstAssigned(t, key);
}

type Teacher = {
  id: string;
  name: string;
  gender: 'male' | 'female' | null;
  email: string;
  disabled: boolean;
  mustChangePassword: boolean;
  canStaffMeeting?: boolean;
  permanentCode: string;
  assignmentsText: string;
};

function GenderSelect({
  id,
  value,
  required,
  onChange,
}: {
  id: string;
  value: string;
  required?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="label">
        Gender
      </label>
      <select id={id} className="input" value={value} required={required} onChange={(e) => onChange(e.target.value)} aria-label="Gender">
        <option value="" disabled>
          Select gender
        </option>
        <option value="male">Male (Sir)</option>
        <option value="female">Female (Ma&apos;am)</option>
      </select>
    </div>
  );
}

export default function AdminTeachersPage() {
  return (
    <AdminShell title="Teachers">
      <TeachersPanel />
    </AdminShell>
  );
}

function TeachersPanel() {
  const [teachers, setTeachers] = useState<Teacher[] | null>(null);
  const [error, setError] = useState('');
  const [secret, setSecret] = useState<{ title: string; lines: [string, string][] } | null>(null);
  const [form, setForm] = useState({ name: '', email: '', gender: '', assignments: '' });
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: '', gender: '', assignments: '' });
  const [filter, setFilter] = useState('');
  const gradeOptions = useGradeOptions();
  const [deleting, setDeleting] = useState<Teacher | null>(null);
  // Item 10: reports-only / schedule-only sub-admins see the list, not the actions.
  const canManage = useAdminPrivileges().can('manageTeachers');
  const [adding, setAdding] = useState(false);
  const [confirm, confirmDialog] = useConfirm();
  /** Messages under the buttons (Dec 6, #120). */
  const createMsg = useFormMessage();
  const listMsg = useFormMessage();

  const load = useCallback(async () => {
    const { ok, data } = await api<{ teachers: Teacher[] }>('/api/admin/teachers');
    if (ok) setTeachers(data.teachers);
    else setError(data.error || 'Could not load teachers');
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    createMsg.clear();
    const { ok, data } = await api<{ teacher: Teacher; temporaryPassword: string }>('/api/admin/teachers', {
      body: form,
    });
    setBusy(false);
    if (!ok) {
      createMsg.error(data.error || 'Could not create teacher');
      return;
    }
    setSecret({
      title: `Teacher created: ${data.teacher.name}`,
      lines: [
        ['Email', data.teacher.email],
        ['Meeting code', data.teacher.permanentCode],
        ['Temporary password', data.temporaryPassword],
      ],
    });
    setForm({ name: '', email: '', gender: '', assignments: '' });
    setAdding(false);
    void load();
  }

  async function patch(id: string, body: Record<string, unknown>) {
    listMsg.clear();
    const payload = { ...body };
    if (!payload.gender) delete payload.gender;
    const { ok, data } = await api(`/api/admin/teachers/${id}`, { method: 'PATCH', body: payload });
    if (!ok) {
      listMsg.error(data.error || 'Update failed');
      return false;
    }
    listMsg.ok('Saved.');
    void load();
    return true;
  }

  async function resetPassword(t: Teacher) {
    const go = await confirm({
      title: `Reset the password for ${t.name}?`,
      body: 'They are signed out everywhere and get a new temporary password, shown to you once.',
      confirmLabel: 'Reset password',
      tone: 'primary',
    });
    if (!go) return;
    const { ok, data } = await api<{ temporaryPassword: string }>(`/api/admin/teachers/${t.id}/reset-password`, {
      method: 'POST',
    });
    if (!ok) {
      listMsg.error(data.error || 'Reset failed');
      return;
    }
    setSecret({
      title: `Password reset for ${t.name}`,
      lines: [
        ['Email', t.email],
        ['Temporary password', data.temporaryPassword],
      ],
    });
    void load();
  }

  async function remove(t: Teacher) {
    listMsg.clear();
    const { ok, data } = await api(`/api/admin/teachers/${t.id}`, { method: 'DELETE' });
    if (!ok) {
      listMsg.error(data.error || 'Delete failed');
      return;
    }
    listMsg.ok(`Deleted ${t.name}.`);
    setDeleting(null);
    void load();
  }

  const filtered = (teachers ?? []).filter((t) =>
    !filter ? true : `${t.name} ${t.email} ${t.assignmentsText}`.toLowerCase().includes(filter.toLowerCase())
  );
  const sorting = useSortedRows<Teacher, TeacherKey>(filtered, teacherSortValue, TEACHER_DEFAULT_SORT);
  const shown = sorting.sorted;

  return (
    <div className="space-y-6">
      <LiveNowBanner />
      {confirmDialog}
      {deleting && (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          confirmLabel="Delete teacher"
          typeToConfirm={deleting.name}
          onConfirm={() => remove(deleting)}
          onClose={() => setDeleting(null)}
        >
          <p>
            {deleting.name} ({deleting.email}) is signed out, any class they are running ends, and their timetable slots, grade assignments
            and meeting code stop working. This cannot be undone.
          </p>
          <p className="text-slate-400">
            Past classes, attendance and chat history stay in reports. The email address becomes free, so you can add the teacher again later
            as a new account.
          </p>
        </ConfirmDialog>
      )}
      {secret && <SecretOnce title={secret.title} lines={secret.lines} onClose={() => setSecret(null)} />}
      {error && (
        <p className="rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm text-danger-fg" role="alert">
          {error}
        </p>
      )}

      {canManage && adding && (
      <Card>
        <CardHeader
          title="Add teacher"
          subtitle="The teacher gets a temporary password (shown once) and a permanent meeting code."
          action={
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          }
        />
        <form onSubmit={create} className="grid gap-4 sm:grid-cols-2">
          <Input label="Name" name="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={80} />
          <Input
            label="Email"
            name="email"
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            required
          />
          <GenderSelect id="teacher-gender" value={form.gender} required onChange={(gender) => setForm({ ...form, gender })} />
          <div className="sm:col-span-2">
            <span className="label">Assigned grades / divisions</span>
            <AssignmentsPicker value={form.assignments} onChange={(a) => setForm({ ...form, assignments: a })} options={gradeOptions} />
            <p className="mt-1.5 text-xs text-slate-500">
              Pick a campus, a grade and a division (or All divisions for the whole grade). Teachers can start extra classes only for these.
            </p>
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={busy}>
              {busy ? 'Creating…' : 'Create teacher'}
            </Button>
            <FormMessage msg={createMsg.msg} onClose={createMsg.clear} testId="teacher-create-msg" />
          </div>
        </form>
      </Card>
      )}

      <Card padding={false}>
        <div className="flex flex-wrap items-center justify-between gap-3 p-5 sm:p-6">
          <h2 className="font-display text-lg font-semibold">All teachers {teachers ? `(${teachers.length})` : ''}</h2>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <input
              className="input sm:w-72"
              placeholder="Search name, email, campus, grade"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              aria-label="Search teachers"
            />
            {canManage && !adding && (
              <Button onClick={() => setAdding(true)} className="whitespace-nowrap">
                Add teacher
              </Button>
            )}
          </div>
        </div>
        <div className="px-5 pb-3 sm:px-6">
          <SortButtons
            options={[
              { key: 'campus', label: 'Campus' },
              { key: 'name', label: 'Name' },
              { key: 'grade', label: 'Grade' },
              { key: 'email', label: 'Email' },
            ]}
            sort={sorting.sort}
            onSort={sorting.onSort}
          />
          <FormMessage msg={listMsg.msg} onClose={listMsg.clear} testId="teacher-list-msg" />
        </div>
        {!teachers ? (
          <p className="px-6 pb-6 text-sm text-slate-400">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="px-6 pb-6 text-sm text-slate-400">{filter ? 'No teachers match that search.' : 'No teachers yet.'}</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {shown.map((t) => (
              <li key={t.id} className="flex flex-col gap-3 px-5 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
                {editing === t.id && canManage ? (
                  <form
                    className="grid w-full items-start gap-3 sm:grid-cols-[1fr_8rem_2fr_auto]"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (await patch(t.id, editForm)) setEditing(null);
                    }}
                  >
                    <input className="input" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} aria-label="Name" required />
                    <select className="input" value={editForm.gender} onChange={(e) => setEditForm({ ...editForm, gender: e.target.value })} aria-label="Gender">
                      <option value="">Not set</option>
                      <option value="male">Male (Sir)</option>
                      <option value="female">Female (Ma&apos;am)</option>
                    </select>
                    <AssignmentsPicker value={editForm.assignments} onChange={(a) => setEditForm({ ...editForm, assignments: a })} options={gradeOptions} />
                    <div className="flex gap-2">
                      <Button type="submit" size="sm">Save</Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-white">{t.name}</p>
                        {t.gender === 'male' && <Badge tone="neutral">Male</Badge>}
                        {t.gender === 'female' && <Badge tone="neutral">Female</Badge>}
                        {t.disabled && <Badge tone="danger">Disabled</Badge>}
                        {t.mustChangePassword && !t.disabled && <Badge tone="warning">Temporary password</Badge>}
                        {t.canStaffMeeting && (
                          <span data-testid="teacher-staff-meeting-badge">
                            <Badge tone="neutral">Staff meetings</Badge>
                          </span>
                        )}
                      </div>
                      <p className="truncate text-sm text-slate-400">{t.email}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        Code <span className="font-mono text-brand-300">{t.permanentCode}</span> ·{' '}
                        {t.assignmentsText ? t.assignmentsText.replace(/@/g, ' · ') : 'No grades assigned'}
                      </p>
                    </div>
                    {canManage && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setEditing(t.id);
                          setEditForm({ name: t.name, gender: t.gender ?? '', assignments: t.assignmentsText });
                        }}
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        data-testid="teacher-staff-meeting-toggle"
                        title={
                          t.canStaffMeeting
                            ? 'Stop this teacher from starting staff meetings'
                            : 'Let this teacher start staff meetings that other teachers join at /join-teacher'
                        }
                        onClick={() => void patch(t.id, { canStaffMeeting: !t.canStaffMeeting })}
                      >
                        {t.canStaffMeeting ? 'Remove staff meetings' : 'Allow staff meetings'}
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => void resetPassword(t)}>
                        Reset password
                      </Button>
                      <Button
                        size="sm"
                        variant={t.disabled ? 'secondary' : 'warning'}
                        onClick={async () => {
                          const ok =
                            t.disabled ||
                            (await confirm({
                              title: `Disable ${t.name}?`,
                              body: 'They are signed out and cannot sign in until you enable them again. Their classes and history are kept.',
                              confirmLabel: 'Disable',
                            }));
                          if (ok) void patch(t.id, { disabled: !t.disabled });
                        }}
                      >
                        {t.disabled ? 'Enable' : 'Disable'}
                      </Button>
                      <Button size="sm" variant="dangerSoft" onClick={() => setDeleting(t)}>
                        Delete
                      </Button>
                    </div>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
