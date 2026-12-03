/**
 * Teacher asks a student to unmute (Dec 3, #105). The student's mic is never
 * switched on remotely (privacy): the student sees a pop-up with Unmute /
 * Stay muted for ASK_MS, and the teacher sees the answer.
 *
 * Packets (SIGNAL_TOPIC, server-originated only):
 *  - to the student: { v:1, type:'unmute-ask', participantId, until }
 *  - to the teacher: { v:1, type:'unmute-answer', participantId, answer }
 */
export const ASK_MS = 30_000;

export type UnmuteAnswer = 'unmuted' | 'stayed' | 'blocked' | 'timeout';
export const UNMUTE_ANSWERS: readonly UnmuteAnswer[] = ['unmuted', 'stayed', 'blocked', 'timeout'];

export type UnmuteAskPacket = { v: 1; type: 'unmute-ask'; participantId: string; until: number };
export type UnmuteAnswerPacket = { v: 1; type: 'unmute-answer'; participantId: string; answer: UnmuteAnswer };

export function decodeUnmutePacket(raw: unknown): UnmuteAskPacket | UnmuteAnswerPacket | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.v !== 1 || typeof o.participantId !== 'string' || !o.participantId || o.participantId.length > 64) return null;
  if (o.type === 'unmute-ask' && typeof o.until === 'number' && Number.isFinite(o.until)) {
    return { v: 1, type: 'unmute-ask', participantId: o.participantId, until: o.until };
  }
  if (o.type === 'unmute-answer' && typeof o.answer === 'string' && (UNMUTE_ANSWERS as readonly string[]).includes(o.answer)) {
    return { v: 1, type: 'unmute-answer', participantId: o.participantId, answer: o.answer as UnmuteAnswer };
  }
  return null;
}

/** What the teacher sees after a student answers. */
export function unmuteAnswerNote(name: string, answer: UnmuteAnswer): string {
  switch (answer) {
    case 'unmuted':
      return `${name} unmuted.`;
    case 'stayed':
      return `${name} chose to stay muted.`;
    case 'blocked':
      return `${name} could not unmute: the microphone is blocked in their browser.`;
    case 'timeout':
      return `${name} did not answer and stays muted.`;
  }
}

export const ASK_TITLE = 'Your teacher is asking you to unmute';
