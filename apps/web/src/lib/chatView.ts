/**
 * Chat window rules (Dec 6, #124). Pure, unit-tested (tests/chatView.test.ts).
 *
 * - The teacher's recipient list: raised hands first (earliest first), then
 *   students recently messaged privately (most recent first), then everyone
 *   else by name.
 * - Scrolling: the chat opens at the first unread message; new messages
 *   follow only when the reader is already at the latest one.
 */
import { naturalCompare } from './naturalSort';
import { filterPeople } from './peopleSearch';

type Person = { id: string; displayName: string; sid?: string | null };
type Msg = { id: string; scope: string; senderParticipantId: string; recipientParticipantId?: string | null; createdAt: string };

export function recipientOrder<P extends Person>(
  students: P[],
  opts: { hands?: readonly { id: string }[]; messages?: readonly Msg[]; query?: string }
): P[] {
  const handRank = new Map<string, number>();
  (opts.hands ?? []).forEach((h, i) => handRank.set(h.id, i));
  // Most recent private exchange with each student.
  const dmAt = new Map<string, number>();
  for (const m of opts.messages ?? []) {
    if (m.scope !== 'DIRECT' && m.scope !== 'TEACHER') continue;
    const t = new Date(m.createdAt).getTime();
    for (const id of [m.senderParticipantId, m.recipientParticipantId]) {
      if (id && Number.isFinite(t) && t > (dmAt.get(id) ?? -1)) dmAt.set(id, t);
    }
  }
  const rank = (p: P) => (handRank.has(p.id) ? 0 : dmAt.has(p.id) ? 1 : 2);
  return filterPeople(students, opts.query ?? '').sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (ra === 0) return handRank.get(a.id)! - handRank.get(b.id)!;
    if (ra === 1) return dmAt.get(b.id)! - dmAt.get(a.id)!;
    return naturalCompare(a.displayName, b.displayName);
  });
}

/** Close enough to the end of the list to count as "reading the latest". */
export const AT_BOTTOM_PX = 32;

export function isAtBottom(el: { scrollHeight: number; scrollTop: number; clientHeight: number }): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= AT_BOTTOM_PX;
}

/**
 * What to do when the message list grows.
 * - 'bottom': follow (the reader was at the latest, or sent it themselves);
 * - 'keep': leave the view where it is and count the new ones.
 */
export function onNewMessages(input: { wasAtBottom: boolean; lastIsMine: boolean }): 'bottom' | 'keep' {
  return input.wasAtBottom || input.lastIsMine ? 'bottom' : 'keep';
}
