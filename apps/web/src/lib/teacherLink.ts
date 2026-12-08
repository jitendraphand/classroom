/**
 * Redis side of the admin's teacher connection status (Dec 8). Rules in
 * teacherLinkLogic.ts. One hash per room: `s` (session id, so the previous
 * class on the same permanent code is ignored), `beat`, `link`.
 */
import { ensureRedis, keys } from './redis';
import { prisma } from './db';
import { MAX_DROPS_KEPT, inClassElsewhere, teacherLinkStatus, parseBeat, parseDrop, parseLink, type BeatState, type TeacherBeat, type TeacherDrop, type TeacherLink } from './teacherLinkLogic';

const TTL_S = 12 * 60 * 60;

async function write(code: string, sessionId: string, field: 'beat' | 'link', value: unknown, opts: { keepLeft?: boolean } = {}) {
  const r = await ensureRedis();
  const k = keys.teacherLink(code);
  const [cur, curBeat] = await r.hmget(k, 's', 'beat');
  // After Leave, a late beat from the closing tab must not undo "Away"; only a
  // new media token (the teacher coming back) clears it.
  if (opts.keepLeft && cur === sessionId) {
    const prev = parseBeat(curBeat);
    if (prev?.st === 'left') return;
    // An older beat of the same tab arriving late (fetch vs beacon) never wins.
    const ct = (value as TeacherBeat).ct;
    if (prev?.ct != null && ct != null && ct < prev.ct) return;
  }
  const m = r.multi();
  if (cur !== sessionId) m.del(k);
  m.hset(k, 's', sessionId, field, JSON.stringify(value)).expire(k, TTL_S);
  await m.exec();
}

/**
 * `fromTab`: a beat from the class tab (ignored after Leave). The token route
 * (teacher reconnecting) and /leave write with fromTab false.
 */
export async function recordTeacherBeat(
  code: string,
  sessionId: string,
  b: { st: BeatState; hidden: boolean; mobile: boolean; ct?: number },
  opts: { fromTab?: boolean; now?: number } = {}
) {
  const beat: TeacherBeat = { at: opts.now ?? Date.now(), ...b };
  await write(code, sessionId, 'beat', beat, { keepLeft: !!opts.fromTab });
}

/** Webhook: the teacher's last connection joined (up) or left. */
export async function recordTeacherLink(code: string, sessionId: string, up: boolean, now = Date.now()) {
  const link: TeacherLink = { up, at: now };
  await write(code, sessionId, 'link', link);
}

/** The teacher's tab reports a drop it recovered from (Part D: shown on the admin's Live card). */
export async function recordTeacherDrop(code: string, sessionId: string, d: Omit<TeacherDrop, 'at'>, now = Date.now()) {
  const r = await ensureRedis();
  const k = keys.teacherDrops(code, sessionId);
  await r.multi().lpush(k, JSON.stringify({ ...d, at: now })).ltrim(k, 0, MAX_DROPS_KEPT - 1).expire(k, TTL_S).exec();
}

export type LinkRecord = { beat: TeacherBeat | null; link: TeacherLink | null; drops: TeacherDrop[] };

/** Records for many rooms in one round trip; a record of another session reads as none. */
export async function readTeacherLinks(rooms: { code: string; sessionId: string }[]): Promise<Map<string, LinkRecord>> {
  const out = new Map<string, LinkRecord>();
  if (!rooms.length) return out;
  try {
    const r = await ensureRedis();
    const p = r.pipeline();
    for (const room of rooms) {
      p.hmget(keys.teacherLink(room.code), 's', 'beat', 'link');
      p.lrange(keys.teacherDrops(room.code, room.sessionId), 0, MAX_DROPS_KEPT - 1);
    }
    const res = (await p.exec()) ?? [];
    rooms.forEach((room, i) => {
      const [err, vals] = res[2 * i] ?? [null, null];
      const [s, beat, link] = (err ? [] : (vals as (string | null)[])) ?? [];
      const [dErr, dVals] = res[2 * i + 1] ?? [null, null];
      const drops = (dErr ? [] : ((dVals as string[]) ?? [])).map(parseDrop).filter((d): d is TeacherDrop => !!d);
      out.set(room.code, s === room.sessionId ? { beat: parseBeat(beat), link: parseLink(link), drops } : { beat: null, link: null, drops });
    });
  } catch (e) {
    console.warn('readTeacherLinks', e instanceof Error ? e.message : e);
  }
  return out;
}

/**
 * Login (Part D): the live class this teacher is teaching right now on some
 * device, or null. Best effort: any failure answers null (sign-in goes on).
 */
export async function teacherLiveClassNow(teacherId: string, now = Date.now()): Promise<{ code: string; title: string } | null> {
  try {
    const rooms = await prisma.room.findMany({
      where: { teacherId, status: { not: 'ENDED' } },
      select: { code: true, sessionId: true, name: true, classSessionId: true },
    });
    if (!rooms.length) return null;
    const links = await readTeacherLinks(rooms.map((r) => ({ code: r.code, sessionId: r.sessionId })));
    for (const r of rooms) {
      const rec = links.get(r.code);
      if (!rec?.beat && !rec?.link) continue;
      if (!inClassElsewhere(teacherLinkStatus({ now, beat: rec.beat, link: rec.link, sfu: null }))) continue;
      const cs = r.classSessionId
        ? await prisma.classSession.findUnique({ where: { id: r.classSessionId }, select: { subject: true } }).catch(() => null)
        : null;
      return { code: r.code, title: cs?.subject?.trim() || r.name };
    }
  } catch (e) {
    console.warn('teacherLiveClassNow', e instanceof Error ? e.message : e);
  }
  return null;
}
