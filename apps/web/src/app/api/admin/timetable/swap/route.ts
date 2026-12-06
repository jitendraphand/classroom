import { z } from 'zod';
import { requireAdminApi } from '@/lib/adminGuard';
import { jsonError, jsonOk } from '@/lib/response';
import { createSwap, swapBody, TimetableError } from '@/lib/timetableAdmin';

/** Swap two teachers' classes for one day (Dec 6, #126). Same privilege as other one-off changes. */
export async function POST(req: Request) {
  const { res } = await requireAdminApi('schedule');
  if (res) return res;
  try {
    const rows = await createSwap(swapBody.parse(await req.json()));
    return jsonOk({ overrides: rows });
  } catch (e) {
    if (e instanceof z.ZodError) return jsonError(e.errors[0]?.message || 'Invalid input');
    if (e instanceof TimetableError) return jsonError(e.message, e.status, e.extra);
    console.error(e);
    return jsonError('Could not save the swap', 500);
  }
}
