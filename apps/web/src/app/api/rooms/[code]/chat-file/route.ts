import { jsonError, jsonOk } from '@/lib/response';
import { overRateLimit } from '@/lib/rateLimit';
import { resolveChatAccess } from '@/lib/chatAccess';
import { readBodyCapped } from '@/lib/whiteboardAssets';
import { CHAT_FILE_MAX_BYTES, detectChatFileType, safeFileName, storeChatFile } from '@/lib/chatFiles';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Upload one chat file (Dec 1): raw bytes, name in ?name=. Teacher or an
 * admitted student. PDF, pictures, Word, Excel, PowerPoint; up to 20 MB;
 * the content must match the type. Answers { id, name, size }; the client
 * then sends "[file:<id>] <name>" as a chat message.
 */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  const ctx = await resolveChatAccess(req, code);
  if (!ctx) return jsonError('Unauthorized', 401);
  if (ctx.room.status === 'ENDED') return jsonError('Class has ended', 410);
  if (!ctx.admitted || !ctx.participantId) return jsonError('Not admitted', 403);
  if (await overRateLimit(`ratelimit:chatfile:${ctx.participantId}`, ctx.isTeacher ? 30 : 6, 60)) {
    return jsonError('Too many files. Wait a minute.', 429);
  }
  const name = safeFileName(new URL(req.url).searchParams.get('name') || '');
  const bytes = await readBodyCapped(req, CHAT_FILE_MAX_BYTES);
  if (!bytes) return jsonError('The file is larger than 20 MB', 413);
  const mime = detectChatFileType(bytes, name);
  if (!mime) return jsonError('Only PDF, pictures, Word, Excel and PowerPoint files can be shared', 400);
  const r = await storeChatFile(code, bytes, { name, mime, by: ctx.participantId });
  if ('error' in r) return jsonError('This class has shared too many files', 413);
  return jsonOk({ id: r.id, name, size: bytes.length });
}
