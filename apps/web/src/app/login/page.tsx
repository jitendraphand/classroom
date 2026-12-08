'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BackLink, BrandLogo } from '@/components/layout/AppHeader';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card } from '@/components/ui/Card';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { endedSessionCopy, isEndedReason, safeNextPath } from '@/lib/sessionClient';
import { COOKIES_BLOCKED, NETWORK_ERROR, inAppBrowserName, loginErrorMessage, oldBrowserReason } from '@/lib/loginClient';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ title: string; body: string } | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  /** This browser may not work for staff sign-in (in-app, too old, cookies off). */
  const [deviceWarn, setDeviceWarn] = useState('');
  /** Part D: the teacher is live in this class on another device (sign-in waits for a choice). */
  const [inClass, setInClass] = useState<{ code: string; title: string } | null>(null);
  useDocumentTitle('Staff login');

  // Read on the client (no useSearchParams, so the page stays static).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    // Never leave credentials in the address bar (old GET form / bad links).
    if (q.has('password') || q.has('email')) {
      q.delete('password');
      q.delete('email');
      const qs = q.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
    }
    const err = q.get('error');
    if (err === 'locked') setError('Too many failed sign-in attempts. Try again in 15 minutes.');
    else if (err) setError(loginErrorMessage({ status: 401, data: {} }));
    const ua = navigator.userAgent || '';
    const app = inAppBrowserName(ua);
    const old = oldBrowserReason(ua);
    if (!navigator.cookieEnabled) setDeviceWarn(COOKIES_BLOCKED);
    else if (app) setDeviceWarn(`This page is open inside ${app}. Sign-in and the class work best in Chrome or Safari: use "Open in browser" from the menu.`);
    else if (old) setDeviceWarn(old);
    const reason = q.get('reason');
    if (isEndedReason(reason)) setNotice(endedSessionCopy(reason));
    setNext(safeNextPath(q.get('next')));
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    await signIn(null);
  }

  /** `takeover`: the class to move to this device (the teacher confirmed), else null. */
  async function signIn(takeover: string | null) {
    if (loading) return;
    setLoading(true);
    setError('');
    setInClass(null);
    // A dropped connection used to leave the button on "Signing in…" forever.
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 20_000);
    let res: Response;
    let data: {
      error?: string;
      attemptsLeft?: number;
      role?: string;
      mustChangePassword?: boolean;
      inClass?: { code: string; title: string };
    };
    try {
      res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password, ...(takeover ? { takeover: true } : {}) }),
        signal: ctrl.signal,
      });
      data = await res.json().catch(() => ({}));
    } catch {
      setLoading(false);
      setError(NETWORK_ERROR);
      return;
    } finally {
      window.clearTimeout(timer);
    }
    if (res.status === 409 && data.inClass) {
      setLoading(false);
      setInClass(data.inClass);
      return;
    }
    if (!res.ok) {
      setLoading(false);
      setError(loginErrorMessage({ status: res.status, data }));
      return;
    }
    // Did this browser keep the session cookie? (private mode, blocked
    // cookies, some in-app browsers): otherwise the next page bounces back here.
    const kept = await fetch('/api/auth/status', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j: { role?: string | null }) => !!j.role)
      .catch(() => true);
    setLoading(false);
    if (!kept) {
      setError(COOKIES_BLOCKED);
      return;
    }
    if (data.mustChangePassword) router.push('/account/password');
    else if (takeover && data.role === 'teacher') router.push(`/classroom/${encodeURIComponent(takeover)}`);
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
        {deviceWarn && (
          <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100" role="status" data-testid="device-warning">
            {deviceWarn}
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
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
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
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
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
          {inClass && (
            <div data-testid="in-class-warning" className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100" role="alert">
              <p className="font-semibold">You are teaching “{inClass.title}” on another device right now.</p>
              <p className="mt-1 text-amber-100/80">
                Signing in here moves the class to this device: the other device leaves the class. Students stay in the class.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" data-testid="in-class-takeover" disabled={loading} onClick={() => void signIn(inClass.code)}>
                  {loading ? 'Signing in…' : 'Sign in here and move the class'}
                </Button>
                <Button type="button" variant="secondary" data-testid="in-class-cancel" onClick={() => setInClass(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
          {error && (
            <p className="text-sm text-danger-fg" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" fullWidth className="py-3" disabled={loading}>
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
