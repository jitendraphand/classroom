'use client';

import { useEffect, useState } from 'react';
import { AdminShell } from '@/components/admin/AdminShell';
import { api } from '@/lib/clientFetch';

type Row = { media: string; kind: string; browser: string; os: string; errName: string; permState: string; count: number };

const KIND_LABEL: Record<string, string> = {
  denied: 'Blocked (no popup)',
  'needs-gesture': 'Needed a tap',
  'in-use': 'In use by another app',
  'not-found': 'No device found',
  insecure: 'Not a secure page',
  unsupported: 'Browser cannot use it',
};

/** Settings → Microphone and camera problems (Dec 1): anonymous daily counts. */
export default function MediaProblemsPage() {
  const [days, setDays] = useState(14);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setRows(null);
    void api<{ rows: Row[] }>(`/api/admin/media-reports?days=${days}`).then(({ ok, data }) => {
      if (ok) setRows(data.rows);
      else setError((data as { error?: string }).error || 'Could not load the reports');
    });
  }, [days]);
  const total = (rows ?? []).reduce((n, r) => n + r.count, 0);
  return (
    <AdminShell title="Microphone and camera problems">
      <p className="text-sm text-slate-400">
        When a browser blocks a microphone or camera in class, the class page sends an anonymous report (no names, IDs or classes): which device,
        which browser and what happened. Use it to see which devices need help. Each person sees step-by-step unblock instructions for their device.
      </p>
      <label className="mt-4 inline-flex items-center gap-2 text-sm text-slate-300">
        Last
        <select className="rounded-lg border border-white/10 bg-surface-1 px-2 py-1" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {[1, 7, 14, 30, 60].map((d) => (
            <option key={d} value={d}>
              {d} {d === 1 ? 'day' : 'days'}
            </option>
          ))}
        </select>
      </label>
      {error && <p className="mt-4 text-sm text-red-300">{error}</p>}
      {rows && rows.length === 0 && <p className="mt-6 text-sm text-slate-400">No problems reported.</p>}
      {rows && rows.length > 0 && (
        <div className="mt-4 overflow-x-auto rounded-2xl border border-white/10">
          <table className="w-full text-left text-sm" data-testid="media-problems">
            <thead className="bg-white/[0.04] text-xs uppercase tracking-wide text-slate-400">
              <tr>
                <th className="px-3 py-2">Count</th>
                <th className="px-3 py-2">What</th>
                <th className="px-3 py-2">Problem</th>
                <th className="px-3 py-2">Device</th>
                <th className="px-3 py-2">Browser</th>
                <th className="px-3 py-2">Detail</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-white/5">
                  <td className="px-3 py-2 font-semibold tabular-nums">{r.count}</td>
                  <td className="px-3 py-2 capitalize">{r.media}</td>
                  <td className="px-3 py-2">{KIND_LABEL[r.kind] ?? r.kind}</td>
                  <td className="px-3 py-2">{r.os}</td>
                  <td className="px-3 py-2">{r.browser}</td>
                  <td className="px-3 py-2 text-xs text-slate-400">
                    {r.errName}, permission {r.permState}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-white/10 text-slate-400">
                <td className="px-3 py-2 font-semibold tabular-nums">{total}</td>
                <td className="px-3 py-2" colSpan={5}>
                  reports in the last {days} {days === 1 ? 'day' : 'days'}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </AdminShell>
  );
}
