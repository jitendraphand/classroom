import { requireAdminApi } from '@/lib/adminGuard';
import { jsonOk } from '@/lib/response';
import { ensureRedis, keys } from '@/lib/redis';
import { parseMediaBlockFields } from '@/lib/mediaBlockReport';

export const dynamic = 'force-dynamic';

/** Mic / camera block counts for the last N days (default 14, max 60). */
export async function GET(req: Request) {
  const { res } = await requireAdminApi(['manageSchool']);
  if (res) return res;
  const days = Math.max(1, Math.min(60, Number(new URL(req.url).searchParams.get('days')) || 14));
  const redis = await ensureRedis();
  const now = Date.now();
  const dayKeys = Array.from({ length: days }, (_, i) => new Date(now - i * 86400_000).toISOString().slice(0, 10));
  const hashes = await Promise.all(dayKeys.map((d) => redis.hgetall(keys.mediaBlocks(d)).catch(() => ({}))));
  return jsonOk({ days, rows: parseMediaBlockFields(hashes as Array<Record<string, string>>) });
}
