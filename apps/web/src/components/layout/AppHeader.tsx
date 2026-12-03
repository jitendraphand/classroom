import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** School logo on a white rounded badge (keeps the dark theme's colours around it).
 *  The header uses the cropped mark: the web-address line is unreadable that small. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <div
      className={cn('flex h-10 w-14 shrink-0 items-center justify-center rounded-xl bg-white p-1 shadow-glow', className)}
      data-testid="brand-logo"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- tiny static logo */}
      <img src="/brand/gurukul-mark.png" alt="Gurukul Olympiad School" className="h-full w-full object-contain" />
    </div>
  );
}

/** The full logo (with the web address) for pages where it shows large enough to read. */
export function BrandLogo({ className }: { className?: string }) {
  return (
    <div
      className={cn('mx-auto mb-6 flex w-48 items-center justify-center rounded-2xl bg-white p-3 shadow-glow', className)}
      data-testid="brand-logo-full"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- static logo */}
      <img src="/brand/gurukul-logo.png" alt="Gurukul Olympiad School, www.gurukulschool.net" className="h-auto w-full" width={394} height={274} />
    </div>
  );
}

export function AppHeader({
  right,
  compact,
  subtitle,
  homeHref = '/',
}: {
  /** Where the logo goes. Admin and teacher pages point it at their "Today's classes" view. */
  homeHref?: string;
  right?: ReactNode;
  compact?: boolean;
  subtitle?: string;
}) {
  return (
    <header
      className={cn(
        'flex items-center justify-between gap-4',
        compact ? 'mb-6' : 'mb-10'
      )}
    >
      <Link href={homeHref} aria-label="Home" className="group flex items-center gap-3 focus-visible:rounded-xl">
        <LogoMark />
        <div>
          <p className="font-display text-base font-semibold tracking-tight text-white group-hover:text-brand-200">
            e-Gurukul
          </p>
          <p className="text-2xs text-slate-500">
            {subtitle || 'Live teaching · selective video'}
          </p>
        </div>
      </Link>
      {right && <div className="flex flex-wrap items-center justify-end gap-2">{right}</div>}
    </header>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="mb-6 inline-flex items-center gap-1.5 text-sm text-slate-400 transition hover:text-white"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path
          d="M15 18l-6-6 6-6"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {children}
    </Link>
  );
}
