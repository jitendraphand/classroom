'use client';

import { useEffect, useState } from 'react';
import { BrandLogo } from '@/components/layout/AppHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { rememberClassroomRole } from '@/lib/classroomClient';
import { STAFF_NAME_MAX } from '@/lib/staffJoin';

const STORE_NAME = 'joinTeacher.name';
const STORE_CAMPUS = 'joinTeacher.campus';

/** /join-teacher: name, campus, meeting code, Join (Dec 11). */
export function StaffJoinForm({ campuses, code: presetCode }: { campuses: { name: string; label: string }[]; code?: string }) {
  const [name, setName] = useState('');
  const [campus, setCampus] = useState(campuses.length === 1 ? campuses[0]!.name : '');
  const [code, setCode] = useState(presetCode ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Until the page is interactive a tap would submit the plain HTML form
  // (a GET that puts the name in the address bar): Join waits for it.
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(true);
    try {
      setName((n) => n || localStorage.getItem(STORE_NAME) || '');
      const c = localStorage.getItem(STORE_CAMPUS);
      if (c && campuses.some((x) => x.name === c)) setCampus((v) => v || c);
    } catch {
      /* private mode */
    }
  }, [campuses]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!name.trim() || !campus || !code.trim()) {
      setError('Type your name, select your campus and type the meeting code.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/join-teacher', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, campus, code }),
      });
      const data = (await res.json().catch(() => ({}))) as { redirect?: string; code?: string; error?: string };
      if (!res.ok || !data.redirect || !data.code) {
        setError(data.error || 'Could not join. Please try again.');
        setBusy(false);
        return;
      }
      try {
        localStorage.setItem(STORE_NAME, name.trim());
        localStorage.setItem(STORE_CAMPUS, campus);
      } catch {
        /* private mode */
      }
      rememberClassroomRole(data.code, 'student');
      window.location.href = data.redirect;
    } catch {
      setError('No connection. Check your internet and try again.');
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10 sm:px-6">
      <BrandLogo />
      <Card>
        <h1 className="font-display text-2xl font-semibold text-white">Join the staff meeting</h1>
        <p className="mt-1 text-sm text-slate-400">You join with your microphone muted. The presenter can let you speak.</p>
        <form className="mt-6 space-y-4" method="post" onSubmit={submit} noValidate data-testid="staff-join-form">
          <div>
            <label htmlFor="staff-name" className="label">
              Your name
            </label>
            <input
              id="staff-name"
              name="name"
              className="input py-3 text-base"
              placeholder="First name or full name"
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, STAFF_NAME_MAX))}
              maxLength={STAFF_NAME_MAX}
              autoComplete="name"
              autoCapitalize="words"
              autoFocus
              required
            />
          </div>
          <div>
            <label htmlFor="staff-campus" className="label">
              Campus
            </label>
            <select
              id="staff-campus"
              name="campus"
              className="input py-3 text-base"
              value={campus}
              onChange={(e) => setCampus(e.target.value)}
              required
            >
              <option value="" disabled>
                Select your campus
              </option>
              {campuses.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.label || c.name}
                </option>
              ))}
            </select>
          </div>
          {!presetCode && (
            <div>
              <label htmlFor="staff-code" className="label">
                Meeting code
              </label>
              <input
                id="staff-code"
                name="code"
                className="input py-3 font-mono text-base uppercase tracking-[0.2em]"
                placeholder="From the presenter"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 12))}
                autoCapitalize="characters"
                autoComplete="off"
                required
              />
            </div>
          )}
          {presetCode && (
            <p className="text-sm text-slate-400">
              Meeting code <span className="font-mono tracking-[0.2em] text-brand-300">{presetCode}</span>
            </p>
          )}
          {error && (
            <p className="rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm text-danger-fg" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" fullWidth disabled={busy || !ready} data-testid="staff-join-submit">
            {busy ? 'Joining…' : 'Join'}
          </Button>
        </form>
      </Card>
    </main>
  );
}
