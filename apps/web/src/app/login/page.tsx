'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BackLink, BrandLogo } from '@/components/layout/AppHeader';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card } from '@/components/ui/Card';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { endedSessionCopy, isEndedReason, safeNextPath } from '@/lib/sessionClient';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ title: string; body: string } | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  useDocumentTitle('Staff login');

  // Read on the client (no useSearchParams, so the page stays static).
  useEffect(() => {
    setHydrated(true);
    const q = new URLSearchParams(window.location.search);
    // Never leave credentials in the address bar (old GET form / bad links).
    if (q.has('password') || q.has('email')) {
      q.delete('password');
      q.delete('email');
      const qs = q.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
    }
    if (q.get('error')) setError('Invalid email or password');
    const reason = q.get('reason');
    if (isEndedReason(reason)) setNotice(endedSessionCopy(reason));
    setNext(safeNextPath(q.get('next')));
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError('');
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setError(data.error || 'Login failed');
      return;
    }
    if (data.mustChangePassword) router.push('/account/password');
    else if (next && (data.role === 'admin') === next.startsWith('/admin')) router.push(next);
    else router.push(data.role === 'admin' ? '/admin' : '/teacher/dashboard');
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10 sm:px-6">
      <BackLink href="/">Home</BackLink>
      <BrandLogo />
      <Card>
        <h1 className="font-display text-2xl font-semibold tracking-tight">Staff login</h1>
        <p className="mt-2 text-sm text-slate-400">Teachers and the school administrator sign in here.</p>
        {notice && (
          <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm" role="status">
            <p className="font-semibold text-amber-100">{notice.title}</p>
            <p className="mt-1 text-amber-100/80">{notice.body}</p>
          </div>
        )}
        <p className="mt-2 text-xs text-slate-500">
          Signing in here signs this account out on any other device.
        </p>
        <form method="post" action="/api/auth/login" onSubmit={onSubmit} className="mt-6 space-y-4">
          <Input
            label="Email"
            type="email"
            name="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <div className="relative">
            <Input
              label="Password"
              type={showPassword ? 'text' : 'password'}
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="pr-16"
              required
            />
            <button
              type="button"
              className="absolute bottom-0 right-0 flex h-[2.625rem] items-center px-3 text-xs font-semibold text-slate-300 hover:text-white"
              aria-pressed={showPassword}
              aria-controls="password"
              onClick={() => setShowPassword((v) => !v)}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
          {error && (
            <p className="text-sm text-danger-fg" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" fullWidth className="py-3" disabled={loading || !hydrated}>
            {loading ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
        <p className="mt-6 text-center text-sm text-slate-400">
          Teacher accounts are created by the school administrator.
          <br />
          Forgot your password? Ask your school administrator to reset it.
        </p>
      </Card>
    </main>
  );
}
