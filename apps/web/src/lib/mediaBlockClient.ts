/** Send one anonymous mic / camera block report per media per page (Dec 1, lib/mediaBlockReport). */
import type { MediaAccessIssue } from './permissions';

const sent = new Set<string>();

export function reportMediaBlock(issue: MediaAccessIssue | null | undefined): void {
  if (!issue || typeof fetch === 'undefined') return;
  const key = `${issue.media}|${issue.kind}`;
  if (sent.has(key)) return;
  sent.add(key);
  void fetch('/api/media-report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ media: issue.media, kind: issue.kind, errName: issue.errName ?? 'none', permState: issue.permState ?? 'unknown' }),
    keepalive: true,
  }).catch(() => undefined);
}
