/**
 * Files in the class chat (Dec 1): teachers and students attach PDFs,
 * pictures, Word, Excel and PowerPoint files up to 20 MB. Stored on the web
 * server's disk (CHAT_FILES_DIR, default <tmp>/classroom-chat-files) with
 * their details in Redis, and deleted when the class ends.
 *
 * A file is uploaded first, then sent as a chat message "[file:<id>] <name>"
 * (POST /messages), which decides who may download it: everyone for a
 * message to the class, otherwise the sender, the recipient and the teacher.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureRedis } from './redis';

export const CHAT_FILE_MAX_BYTES = 20 * 1024 * 1024;
/** Per class, so one class cannot fill the disk. */
export const CHAT_FILES_ROOM_MAX_BYTES = 400 * 1024 * 1024;
export const CHAT_FILE_ID_RE = /^[a-f0-9]{24}$/;
const TTL_S = 24 * 60 * 60;

export const CHAT_FILE_ACCEPT = '.pdf,.png,.jpg,.jpeg,.gif,.webp,.doc,.docx,.xls,.xlsx,.ppt,.pptx';

const OFFICE: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
};

export type ChatFileMeta = {
  name: string;
  mime: string;
  size: number;
  /** Participant id of the uploader. */
  by: string;
  /** Set when the message is sent: 'all', or the participant ids that may download. */
  audience?: 'all' | string[];
  at: number;
};

const ext = (name: string) => (name.split('.').pop() || '').toLowerCase();

/** Content checks (not just the name): the bytes must match the claimed type. */
export function detectChatFileType(bytes: Uint8Array, name: string): string | null {
  const b = bytes;
  const e = ext(name);
  const starts = (...sig: number[]) => sig.every((v, i) => b[i] === v);
  if (b.length < 8) return null;
  if (e === 'pdf') return starts(0x25, 0x50, 0x44, 0x46) ? 'application/pdf' : null;
  if (e === 'png') return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) ? 'image/png' : null;
  if (e === 'jpg' || e === 'jpeg') return starts(0xff, 0xd8, 0xff) ? 'image/jpeg' : null;
  if (e === 'gif') return starts(0x47, 0x49, 0x46, 0x38) ? 'image/gif' : null;
  if (e === 'webp') return starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 ? 'image/webp' : null;
  if (e === 'docx' || e === 'xlsx' || e === 'pptx') return starts(0x50, 0x4b, 0x03, 0x04) ? OFFICE[e]! : null;
  if (e === 'doc' || e === 'xls' || e === 'ppt') return starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1) ? OFFICE[e]! : null;
  return null;
}

/** A safe display / download name (no path, no control characters). */
export function safeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() || 'file';
  const clean = base.replace(/[\u0000-\u001f\u007f"<>|*?:]/g, '').trim().slice(-120);
  return clean || 'file';
}

/** "[file:<id>] <name>" chat message body → the file reference. */
export function parseFileMessage(body: string): { id: string; name: string } | null {
  const m = /^\[file:([a-f0-9]{24})\] (.+)$/.exec(body.trim());
  return m ? { id: m[1]!, name: m[2]! } : null;
}

export function fileMessageBody(id: string, name: string): string {
  return `[file:${id}] ${safeFileName(name)}`;
}

/** May this participant download the file? The teacher always may. */
export function mayDownload(meta: ChatFileMeta, who: { participantId: string | null; isTeacher: boolean }): boolean {
  if (who.isTeacher) return true;
  if (!who.participantId) return false;
  if (meta.by === who.participantId) return true;
  if (meta.audience === 'all') return true;
  return Array.isArray(meta.audience) && meta.audience.includes(who.participantId);
}

const metaKey = (code: string) => `room:${code}:chatfiles`;
const bytesKey = (code: string) => `room:${code}:chatfiles-bytes`;

export function chatFilesDir(): string {
  return process.env.CHAT_FILES_DIR || path.join(os.tmpdir(), 'classroom-chat-files');
}

function filePath(code: string, id: string): string {
  return path.join(chatFilesDir(), code.replace(/[^A-Z0-9]/gi, ''), id);
}

export async function storeChatFile(code: string, bytes: Uint8Array, meta: Omit<ChatFileMeta, 'at' | 'size'>): Promise<{ id: string } | { error: 'full' }> {
  const redis = await ensureRedis();
  const used = Number(await redis.get(bytesKey(code))) || 0;
  if (used + bytes.length > CHAT_FILES_ROOM_MAX_BYTES) return { error: 'full' };
  const id = randomBytes(12).toString('hex');
  const p = filePath(code, id);
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, bytes);
  const full: ChatFileMeta = { ...meta, size: bytes.length, at: Date.now() };
  await redis
    .multi()
    .hset(metaKey(code), id, JSON.stringify(full))
    .expire(metaKey(code), TTL_S)
    .incrby(bytesKey(code), bytes.length)
    .expire(bytesKey(code), TTL_S)
    .exec();
  return { id };
}

export async function chatFileMeta(code: string, id: string): Promise<ChatFileMeta | null> {
  if (!CHAT_FILE_ID_RE.test(id)) return null;
  const raw = await (await ensureRedis()).hget(metaKey(code), id);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ChatFileMeta;
  } catch {
    return null;
  }
}

/** Record who may download it (once, when the chat message is sent). */
export async function setChatFileAudience(code: string, id: string, audience: 'all' | string[]): Promise<void> {
  const meta = await chatFileMeta(code, id);
  if (!meta) return;
  await (await ensureRedis()).hset(metaKey(code), id, JSON.stringify({ ...meta, audience }));
}

export async function readChatFile(code: string, id: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(filePath(code, id)));
  } catch {
    return null;
  }
}

/** Class ended: every chat file of the class goes. */
export async function clearChatFiles(code: string): Promise<void> {
  await rm(path.join(chatFilesDir(), code.replace(/[^A-Z0-9]/gi, '')), { recursive: true, force: true }).catch(() => undefined);
  await (await ensureRedis()).del(metaKey(code), bytesKey(code)).catch(() => undefined);
}
