/** Part J: storing and pruning connection log events (server only). */
import { prisma } from './db';
import { clientLogRetentionDays, type ClientLogEvent } from './clientLogLogic';

export async function insertClientLogs(
  owner: { roomCode: string; classSessionId: string | null; role: 'TEACHER' | 'STUDENT'; who: string },
  events: ClientLogEvent[]
): Promise<number> {
  if (!events.length) return 0;
  const { count } = await prisma.clientLog.createMany({
    data: events.map((e) => ({
      at: new Date(e.t),
      roomCode: owner.roomCode,
      classSessionId: owner.classSessionId,
      role: owner.role,
      who: owner.who,
      kind: e.k,
      ...(e.d ? { data: e.d } : {}),
    })),
  });
  return count;
}

const BATCH = 5_000;

/** Delete events older than the retention (default 5 days), in batches. */
export async function pruneClientLogs(now = new Date(), days = clientLogRetentionDays()): Promise<number> {
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  let total = 0;
  for (;;) {
    const n = await prisma.$executeRaw`DELETE FROM "ClientLog" WHERE "id" IN (SELECT "id" FROM "ClientLog" WHERE "createdAt" < ${cutoff} LIMIT ${BATCH})`;
    total += n;
    if (n < BATCH) return total;
    await new Promise((r) => setTimeout(r, 200));
  }
}
