import { prisma } from '@/lib/db';
import { getTeacherSession } from '@/lib/auth';
import { jsonError, jsonOk } from '@/lib/response';
import { overRateLimit } from '@/lib/rateLimit';
import { ASSET_MAX_BYTES, readBodyCapped, storeAsset } from '@/lib/whiteboardAssets';
import { PdfRenderUnavailable, renderPdfOnServer } from '@/lib/pdfServerRender';
import { checkOfficeFile, OFFICE_MAX_BYTES } from '@/lib/officeImportLogic';
import { convertOfficeToPdf, OfficeConvertBusy, OfficeConvertUnavailable } from '@/lib/officeConvert';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 180;

/**
 * Teacher: import a Word, PowerPoint or Excel file onto the whiteboard
 * (Dec 6, #123). Body: the file bytes; `?name=` the file name. The file is
 * converted to PDF in the network-less office-convert container, then each
 * page (up to 40) is rendered with poppler and stored as a whiteboard image.
 * Answers `{ pages: [{ id, w, h }], total }`, like the PDF route.
 */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  const teacher = await getTeacherSession();
  if (!teacher) return jsonError('Unauthorized', 401);
  const room = await prisma.room.findUnique({ where: { code }, select: { teacherId: true, status: true } });
  if (!room || room.teacherId !== teacher.id) return jsonError('Room not found', 404);
  if (room.status === 'ENDED') return jsonError('Class ended', 410, { ended: true });
  const name = new URL(req.url).searchParams.get('name') ?? '';
  // Cheap checks before reading the body.
  const pre = checkOfficeFile(name, new Uint8Array([1]));
  if (!pre.ok && pre.status === 415) return jsonError(pre.error, 415);
  if (await overRateLimit(`ratelimit:wboffice:${code}`, 10, 300)) return jsonError('Too many documents at once. Wait a few minutes.', 429);
  const bytes = await readBodyCapped(req, OFFICE_MAX_BYTES);
  if (!bytes) return jsonError('The file is larger than 40 MB.', 413);
  const check = checkOfficeFile(name, bytes);
  if (!check.ok) return jsonError(check.error, check.status);
  let pdf: Uint8Array;
  try {
    pdf = await convertOfficeToPdf(bytes, check.ext);
  } catch (e) {
    if (e instanceof OfficeConvertUnavailable) return jsonError('Word, PowerPoint and Excel import is not set up on this server.', 501);
    if (e instanceof OfficeConvertBusy) return jsonError(e.message, 503);
    return jsonError(e instanceof Error && e.message.length < 120 ? e.message : 'This document could not be converted', 422);
  }
  let out: Awaited<ReturnType<typeof renderPdfOnServer>>;
  try {
    out = await renderPdfOnServer(pdf);
  } catch (e) {
    if (e instanceof PdfRenderUnavailable) return jsonError('Page rendering is not set up on this server.', 501);
    return jsonError('The converted document could not be opened', 422);
  }
  const pages: Array<{ id: string; w: number; h: number }> = [];
  for (const p of out.pages) {
    if (p.bytes.length > ASSET_MAX_BYTES) continue; // a picture-heavy page over the asset limit is skipped
    const id = await storeAsset(code, p.bytes, 'image/jpeg');
    if (!id) return jsonError('This class has too many whiteboard images', 413, { pages });
    pages.push({ id, w: p.w, h: p.h });
  }
  if (!pages.length) return jsonError('No page of this document could be added', 422);
  return jsonOk({ pages, total: out.total });
}
