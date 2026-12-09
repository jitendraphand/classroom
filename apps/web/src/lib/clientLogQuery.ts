/** Part J2: reading connection logs for the admin page (server only, full admins). */
import { prisma } from './db';
import { clientLogRetentionDays, describeClientLog, isClientLogProblem } from './clientLogLogic';

export type ClientLogPerson = {
  who: string;
  role: 'TEACHER' | 'STUDENT';
  label: string;
  detail: string;
  events: number;
  problems: number;
  last: string;
  classes: string[];
};

const since = () => new Date(Date.now() - clientLogRetentionDays() * 24 * 60 * 60 * 1000);
/** Kinds that can be a problem: the only rows read to count problems. */
const PROBLEM_KINDS = ['connfail', 'cantconnect', 'gum', 'dropped', 'disc', 'media', 'quality', 'perm', 'online', 'reconn', 'netlevel'];

/** Who label: teachers by name and email; students by school ID and class only (no name). */
async function labels(whos: string[]): Promise<Map<string, { label: string; detail: string }>> {
  const out = new Map<string, { label: string; detail: string }>();
  const plain = whos.filter((w) => !w.startsWith('p:'));
  const [teachers, students] = await Promise.all([
    prisma.teacher.findMany({ where: { id: { in: plain } }, select: { id: true, name: true, email: true } }),
    prisma.student.findMany({ where: { id: { in: plain } }, select: { id: true, externalId: true, campus: true, grade: true, division: true } }),
  ]);
  for (const t of teachers) out.set(t.id, { label: t.name, detail: t.email });
  for (const s of students) out.set(s.id, { label: `Student ${s.externalId}`, detail: `${s.grade}-${s.division} · ${s.campus}` });
  for (const w of whos) if (!out.has(w)) out.set(w, { label: w.startsWith('p:') ? 'Student without school ID' : 'Unknown', detail: w.slice(0, 14) });
  return out;
}

export async function clientLogPeople(opts: { q?: string; roomCode?: string }): Promise<ClientLogPerson[]> {
  const from = since();
  const whoIn: string[] = [];
  const rooms: string[] = [];
  if (opts.roomCode) rooms.push(opts.roomCode);
  if (opts.q) {
    const q = opts.q;
    const [students, teachers] = await Promise.all([
      prisma.student.findMany({ where: { externalId: { startsWith: q, mode: 'insensitive' } }, select: { id: true }, take: 50 }),
      prisma.teacher.findMany({
        where: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }] },
        select: { id: true },
        take: 50,
      }),
    ]);
    whoIn.push(...students.map((s) => s.id), ...teachers.map((t) => t.id));
    if (/^[A-Za-z0-9]{4,12}$/.test(q)) rooms.push(q.toUpperCase());
  }
  if (!whoIn.length && !rooms.length) return [];
  const where = {
    createdAt: { gte: from },
    ...(opts.roomCode && !opts.q
      ? { roomCode: opts.roomCode }
      : { OR: [...(whoIn.length ? [{ who: { in: whoIn } }] : []), ...(rooms.length ? [{ roomCode: { in: rooms } }] : [])] }),
  };
  const groups = await prisma.clientLog.groupBy({
    by: ['who', 'role', 'roomCode'],
    where,
    _count: { _all: true },
    _max: { at: true },
  });
  const byWho = new Map<string, ClientLogPerson>();
  for (const g of groups) {
    const p = byWho.get(g.who) ?? {
      who: g.who,
      role: g.role === 'TEACHER' ? 'TEACHER' : 'STUDENT',
      label: '',
      detail: '',
      events: 0,
      problems: 0,
      last: '',
      classes: [],
    };
    p.events += g._count._all;
    const last = g._max.at?.toISOString() ?? '';
    if (last > p.last) p.last = last;
    if (!p.classes.includes(g.roomCode)) p.classes.push(g.roomCode);
    byWho.set(g.who, p);
  }
  const people = [...byWho.values()].slice(0, 200);
  if (!people.length) return [];
  const candidates = await prisma.clientLog.findMany({
    where: { ...where, who: { in: people.map((p) => p.who) }, kind: { in: PROBLEM_KINDS } },
    select: { who: true, kind: true, data: true },
    take: 20_000,
  });
  for (const c of candidates) {
    if (isClientLogProblem(c.kind, c.data as Record<string, unknown> | null)) {
      const p = byWho.get(c.who);
      if (p) p.problems += 1;
    }
  }
  const names = await labels(people.map((p) => p.who));
  for (const p of people) Object.assign(p, names.get(p.who));
  return people.sort((a, b) => b.problems - a.problems || b.last.localeCompare(a.last));
}

export type ClientLogLine = { at: string; roomCode: string; kind: string; text: string; problem: boolean };

export async function clientLogTimeline(
  who: string,
  roomCode?: string
): Promise<{ who: string; role: string; label: string; detail: string; lines: ClientLogLine[]; truncated: boolean } | null> {
  const LIMIT = 3000;
  const rows = await prisma.clientLog.findMany({
    where: { who, createdAt: { gte: since() }, ...(roomCode ? { roomCode } : {}) },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    take: LIMIT + 1,
    select: { at: true, roomCode: true, role: true, kind: true, data: true },
  });
  if (!rows.length) return null;
  const name = (await labels([who])).get(who)!;
  return {
    who,
    role: rows[0]!.role,
    ...name,
    truncated: rows.length > LIMIT,
    // Newest LIMIT events, shown oldest first.
    lines: rows.slice(0, LIMIT).reverse().map((r) => {
      const d = r.data as Record<string, unknown> | null;
      return { at: r.at.toISOString(), roomCode: r.roomCode, kind: r.kind, text: describeClientLog(r.kind, d), problem: isClientLogProblem(r.kind, d) };
    }),
  };
}
