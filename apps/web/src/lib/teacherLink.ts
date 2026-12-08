/**
 * Redis side of the admin's teacher connection status (Dec 8). Rules in
 * teacherLinkLogic.ts. One hash per room: `s` (session id, so the previous
 * class on the same permanent code is ignored), `beat`, `link`.
 */
import { ensureRedis, keys } from './redis';
import { parseBeat, parseLink, type BeatState, type TeacherBeat, type TeacherLink } from './teacherLinkLogic';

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

export type LinkRecord = { beat: TeacherBeat | null; link: TeacherLink | null };

/** Records for many rooms in one round trip; a record of another session reads as none. */
export async function readTeacherLinks(rooms: { code: string; sessionId: string }[]): Promise<Map<string, LinkRecord>> {
  const out = new Map<string, LinkRecord>();
  if (!rooms.length) return out;
  try {
    const r = await ensureRedis();
    const p = r.pipeline();
    for (const room of rooms) p.hmget(keys.teacherLink(room.code), 's', 'beat', 'link');
    const res = (await p.exec()) ?? [];
    rooms.forEach((room, i) => {
      const [err, vals] = res[i] ?? [null, null];
      const [s, beat, link] = (err ? [] : (vals as (string | null)[])) ?? [];
      out.set(room.code, s === room.sessionId ? { beat: parseBeat(beat), link: parseLink(link) } : { beat: null, link: null });
    });
  } catch (e) {
    console.warn('readTeacherLinks', e instanceof Error ? e.message : e);
  }
  return out;
}
