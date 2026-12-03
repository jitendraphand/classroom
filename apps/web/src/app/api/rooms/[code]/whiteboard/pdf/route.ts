import { prisma } from '@/lib/db';
import { getTeacherSession } from '@/lib/auth';
import { jsonError, jsonOk } from '@/lib/response';
import { overRateLimit } from '@/lib/rateLimit';
import { ASSET_MAX_BYTES, readBodyCapped, storeAsset } from '@/lib/whiteboardAssets';
import { PdfRenderUnavailable, looksLikePdf, renderPdfOnServer } from '@/lib/pdfServerRender';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

const PDF_MAX_BYTES = 40 * 1024 * 1024;

/**
 * Teacher: a PDF the browser could not open itself (older iPads, Dec 3 #108).
 * Body: the PDF bytes. Each page is rendered on the server and stored as a
 * whiteboard image; answers `{ pages: [{ id, w, h }], total }`.
 */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  const teacher = await getTeacherSession();
  if (!teacher) return jsonError('Unauthorized', 401);
  const room = await prisma.room.findUnique({ where: { code }, select: { teacherId: true, status: true } });
  if (!room || room.teacherId !== teacher.id) return jsonError('Room not found', 404);
  if (room.status === 'ENDED') return jsonError('Class ended', 410, { ended: true });
  if (await overRateLimit(`ratelimit:wbpdf:${code}`, 6, 300)) return jsonError('Too many PDFs at once. Wait a few minutes.', 429);
  const bytes = await readBodyCapped(req, PDF_MAX_BYTES);
  if (!bytes) return jsonError('PDF is larger than 40 MB', 413);
  if (!looksLikePdf(bytes)) return jsonError('This file is not a PDF', 400);
  let out: Awaited<ReturnType<typeof renderPdfOnServer>>;
  try {
    out = await renderPdfOnServer(bytes);
  } catch (e) {
    if (e instanceof PdfRenderUnavailable) return jsonError('PDF import from this device is not set up on the server', 501);
    return jsonError(e instanceof Error && e.message.length < 120 ? e.message : 'This PDF could not be opened', 422);
  }
  const pages: Array<{ id: string; w: number; h: number }> = [];
  for (const p of out.pages) {
    if (p.bytes.length > ASSET_MAX_BYTES) continue; // a picture-heavy page over 2 MB is skipped
    const id = await storeAsset(code, p.bytes, 'image/jpeg');
    if (!id) return jsonError('This class has too many whiteboard images', 413, { pages });
    pages.push({ id, w: p.w, h: p.h });
  }
  if (!pages.length) return jsonError('No page of this PDF could be added', 422);
  return jsonOk({ pages, total: out.total });
}
