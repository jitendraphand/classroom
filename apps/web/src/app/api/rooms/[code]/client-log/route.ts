import { roomRowCached } from '@/lib/roomStateCache';
import { resolveRoomAccess } from '@/lib/auth';
import { jsonError, jsonOk } from '@/lib/response';
import { overRateLimit } from '@/lib/rateLimit';
import { parseClientLogBatch, CLIENT_LOG_POSTS_PER_MIN } from '@/lib/clientLogLogic';
import { insertClientLogs } from '@/lib/clientLogStore';

/**
 * Part J: a batch of connection log events from the class page (lib/clientLog).
 * Who it is comes from the session cookie, never from the body. Teacher →
 * Teacher.id; student → Student.id (school ID shown to admins), or the
 * participant id for a student without a school record. Admins read it on the
 * Connection logs page (full admins only). Kept CLIENT_LOG_RETENTION_DAYS.
 */
export const dynamic = 'force-dynamic';

const MAX_BODY = 24 * 1024;

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  const url = new URL(req.url);
  const forceStudent =
    url.searchParams.get('as') === 'student' || req.headers.get('x-classroom-as') === 'student';
  const room = await roomRowCached(code);
  if (!room) return jsonError('Room not found', 404);

  const text = await req.text().catch(() => '');
  if (!text || text.length > MAX_BODY) return jsonError('Invalid input');
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    return jsonError('Invalid input');
  }

  const access = await resolveRoomAccess(room, { forceStudent });
  let who: string;
  let role: 'TEACHER' | 'STUDENT';
  let classSessionId: string | null = room.sessionId ?? null;
  if (access.mode === 'teacher' && access.teacher) {
    who = access.teacher.id;
    role = 'TEACHER';
  } else if (access.mode === 'student' && access.student) {
    const p = access.student;
    who = p.studentId ?? `p:${p.id}`;
    role = 'STUDENT';
    classSessionId = p.classSessionId ?? classSessionId;
  } else {
    return jsonError('Unauthorized', 401);
  }
  if (await overRateLimit(`ratelimit:clientlog:${who}`, CLIENT_LOG_POSTS_PER_MIN, 60)) {
    return jsonError('Too many requests', 429);
  }
  const events = parseClientLogBatch(body, Date.now());
  if (events.length) {
    await insertClientLogs({ roomCode: code, classSessionId, role, who }, events).catch((e) =>
      console.warn('client-log', e instanceof Error ? e.message : e)
    );
  }
  return jsonOk({ ok: true, n: events.length });
}
