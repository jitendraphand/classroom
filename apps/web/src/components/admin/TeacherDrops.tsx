'use client';

import { dropLine, type TeacherDrop } from '@/lib/teacherLinkLogic';
import { formatTime } from '@/lib/timeFormat';

/**
 * Dec 8 Part D: every time the teacher's class connection dropped and came
 * back in this class, newest first, with the likely cause. Shown in the
 * admin's live view so "the teacher keeps disconnecting" has evidence.
 */
export function TeacherDropList({ drops }: { drops: TeacherDrop[] | undefined }) {
  if (!drops?.length) return null;
  return (
    <details data-testid="teacher-drop-list" className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
      <summary className="cursor-pointer select-none font-medium">
        Teacher connection dropped {drops.length} time{drops.length === 1 ? '' : 's'} in this class
      </summary>
      <ul className="mt-2 space-y-1 text-amber-100/90">
        {drops.map((d, i) => (
          <li key={`${d.at}-${i}`}>{dropLine(d, (ms) => formatTime(ms))}</li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-amber-200/70">
        Many short drops on the same device usually mean weak Wi-Fi or mobile data. &quot;Class tab closed or reloaded&quot; means the
        teacher closed or refreshed the page.
      </p>
    </details>
  );
}
