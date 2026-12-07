'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAdminMe } from '@/components/admin/AdminShell';
import { allowed } from '@/lib/adminSections';
import { api } from '@/lib/clientFetch';

type Row = { key: string; subject: string; audience: string; teacherId?: string; teacherName: string; start: string; tag: string; lateMinutes?: number };

/** Timetable link that opens the one-off form on this class (timetabled classes only). */
function substituteHref(r: Row): string | null {
  if (!r.teacherId || !/^slot:[^:]+:\d{4}-\d{2}-\d{2}$/.test(r.key)) return null;
  return `/admin/timetable?sub=${encodeURIComponent(r.key)}&teacher=${encodeURIComponent(r.teacherId)}#one-off`;
}

/** Classes that should be live by now but have no teacher yet (from the Today board). */
export function LateClasses() {
  const [late, setLate] = useState<Row[]>([]);
  const me = useAdminMe();
  const canSchedule = !!me && allowed(['schedule'], me.privileges, me.kind);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      void api<{ classes: Row[] }>('/api/admin/today').then(({ ok, data }) => {
        if (!cancelled && ok) setLate(data.classes.filter((c) => c.tag === 'late'));
      });
    };
    load();
    const t = setInterval(load, 30_000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  if (!late.length) return null;
  return (
    <section className="mb-6 rounded-2xl border border-amber-400/30 bg-amber-500/10 p-4" aria-labelledby="late-heading">
      <h2 id="late-heading" className="font-semibold text-amber-100">
        Should be live now ({late.length})
      </h2>
      <ul className="mt-2 space-y-1.5 text-sm text-amber-50">
        {late.map((c) => (
          <li key={c.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1" data-testid="late-row">
            <span>
              <span className="font-medium">{c.subject}</span> · {c.audience} · {c.teacherName}{' '}
              <span className="text-amber-200">— started at {c.start}, teacher not in yet ({c.lateMinutes ?? 0} min)</span>
            </span>
            {canSchedule && substituteHref(c) && (
              <Link href={substituteHref(c)!} className="btn-secondary min-h-[32px] px-3 py-1 text-xs" data-testid="late-substitute">
                Give a substitute
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
