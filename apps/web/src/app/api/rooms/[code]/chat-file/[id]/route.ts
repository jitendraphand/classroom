import { jsonError } from '@/lib/response';
import { resolveChatAccess } from '@/lib/chatAccess';
import { chatFileMeta, mayDownload, readChatFile } from '@/lib/chatFiles';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Download a chat file: class members who could see its message (everyone for
 * a class message; sender, recipient and teacher otherwise). Pictures may be
 * shown inline (?inline=1); everything else downloads.
 */
export async function GET(req: Request, { params }: { params: Promise<{ code: string; id: string }> }) {
  const { code: rawCode, id } = await params;
  const code = rawCode.toUpperCase();
  const ctx = await resolveChatAccess(req, code);
  if (!ctx) return jsonError('Unauthorized', 401);
  const meta = await chatFileMeta(code, id);
  if (!meta || !mayDownload(meta, { participantId: ctx.participantId, isTeacher: ctx.isTeacher })) return jsonError('File not found', 404);
  const bytes = await readChatFile(code, id);
  if (!bytes) return jsonError('File not found', 404);
  const inline = new URL(req.url).searchParams.get('inline') === '1' && meta.mime.startsWith('image/');
  const ascii = meta.name.replace(/[^\x20-\x7e]/g, '_');
  return new Response(bytes as Uint8Array<ArrayBuffer>, {
    headers: {
      'Content-Type': meta.mime,
      'Content-Length': String(bytes.length),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self'",
      'Cache-Control': 'private, no-store',
    },
  });
}
