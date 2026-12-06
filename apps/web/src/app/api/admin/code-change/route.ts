import { z } from 'zod';
import { requireAdminApi } from '@/lib/adminGuard';
import { jsonError, jsonOk } from '@/lib/response';
import { changeCode, forgetAliasSets, setExtraCode } from '@/lib/codeChange';
import { codeStoredCount } from '@/lib/codeUsage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const schema = z.object({
  kind: z.enum(['campus', 'grade', 'division']),
  id: z.string().min(1).max(64),
  code: z.string().min(1).max(40),
  label: z.string().max(40).optional(),
  /** false (default): preview counts only, nothing changes. */
  apply: z.boolean().optional(),
  /** Dec 6: add or remove an extra code instead (nothing moves). */
  extra: z.enum(['add', 'remove']).optional(),
});

/**
 * Admin → Grades & divisions → "Change code" (Dec 4, #110). Moves a campus,
 * grade or division to a new code everywhere in one transaction and keeps the
 * old code as an alias so existing school-app join links keep working.
 * CSRF/Origin checks are applied by the middleware.
 */
export async function POST(req: Request) {
  const g = await requireAdminApi('manageSchool');
  if (g.res) return g.res;
  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await req.json());
  } catch {
    return jsonError('Invalid input');
  }
  if (body.extra) {
    const x = await setExtraCode({
      kind: body.kind,
      id: body.id,
      code: body.code,
      remove: body.extra === 'remove',
      adminId: g.admin.id,
      usedAsCode: (code, grade) => codeStoredCount(body.kind, code, grade),
    });
    if (!x.ok) return jsonError(x.error, x.status);
    forgetAliasSets();
    return jsonOk(x);
  }
  const r = await changeCode({ ...body, apply: !!body.apply, adminId: g.admin.id });
  if (!r.ok) return jsonError(r.error, r.status);
  if (r.applied) forgetAliasSets();
  return jsonOk(r);
}
