import { requireAdminApi } from '@/lib/adminGuard';
import { jsonError, jsonOk } from '@/lib/response';
import { clientLogPeople, clientLogTimeline } from '@/lib/clientLogQuery';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Part J2: connection logs for full (system) administrators only — never
 * sub-admins or teachers (owner's choice, Dec 9; most students are minors).
 *   ?q=<school ID | teacher name or email | class code>  → people found
 *   ?class=<code>                                         → people in that class
 *   ?who=<id>[&class=<code>]                              → one person's timeline
 */
export async function GET(req: Request) {
  const g = await requireAdminApi('SYSTEM');
  if (g.res) return g.res;
  const url = new URL(req.url);
  const who = url.searchParams.get('who')?.trim() ?? '';
  const cls = url.searchParams.get('class')?.trim().toUpperCase() ?? '';
  const q = url.searchParams.get('q')?.trim() ?? '';
  if (who.length > 64 || cls.length > 16 || q.length > 80) return jsonError('Too long');
  if (cls && !/^[A-Z0-9]+$/.test(cls)) return jsonError('Bad class code');
  if (who) {
    const t = await clientLogTimeline(who, cls || undefined);
    if (!t) return jsonError('Not found', 404);
    return jsonOk(t);
  }
  if (!q && !cls) return jsonOk({ people: [] });
  return jsonOk({ people: await clientLogPeople({ q: q || undefined, roomCode: cls || undefined }) });
}
