import { NextResponse } from 'next/server';
import { ensureRedis, keys } from '@/lib/redis';
import { clientIp, overRateLimit } from '@/lib/rateLimit';
import { mediaBlockField, sanitizeMediaBlock } from '@/lib/mediaBlockReport';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const KEEP_DAYS = 60;

/**
 * Anonymous mic / camera block report (Dec 1): increments a daily count per
 * (media, issue, browser, OS, error, permission state). No personal data is
 * stored. Throttled per IP.
 */
export async function POST(req: Request) {
  const text = await req.text().catch(() => '');
  if (text.length > 1_000) return NextResponse.json({ ok: false }, { status: 413 });
  if (await overRateLimit(`ratelimit:media-report:${clientIp(req)}`, 6, 60)) {
    return NextResponse.json({ ok: false, throttled: true }, { status: 429 });
  }
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* ignore */
  }
  const r = sanitizeMediaBlock(body);
  if (!r) return NextResponse.json({ ok: false }, { status: 400 });
  const ua = (req.headers.get('user-agent') || '').slice(0, 400);
  const day = new Date().toISOString().slice(0, 10);
  try {
    const redis = await ensureRedis();
    await redis.multi().hincrby(keys.mediaBlocks(day), mediaBlockField(r, ua), 1).expire(keys.mediaBlocks(day), KEEP_DAYS * 86400).exec();
  } catch {
    /* counting is best effort */
  }
  return NextResponse.json({ ok: true });
}
