/**
 * LiveKit data-channel topics and trust rules. Only the teacher (and the web
 * server) publish data: students have no data grant (lib/livekit
 * classroomGrant), so everything a student sends — strokes, whiteboard ops,
 * chat, hands, draw requests — goes through an API route that checks the
 * permission and relays it as a server-originated packet. Receivers therefore
 * never accept a packet whose sender is a student identity.
 */

export const CHAT_TOPIC = 'chat';
/** Hand raise, draw-request. Mute still uses STATE_TOPIC (`type: mute`). */
export const SIGNAL_TOPIC = 'cls-signal';

export type SenderKind = 'server' | 'teacher' | 'student' | 'other';

export function senderKind(identity: string | null | undefined): SenderKind {
  if (!identity) return 'server';
  if (identity.startsWith('teacher_') && !identity.endsWith('__screen')) return 'teacher';
  if (identity.startsWith('student_')) return 'student';
  return 'other';
}

/**
 * Chat packets. Server-originated (no identity) are always trusted. The
 * teacher may send a stored message with senderRole TEACHER. Students cannot
 * publish data, so nothing from a student identity is accepted (their
 * messages arrive as the server's push).
 */
export function chatPacketTrusted(opts: {
  senderIdentity: string | null | undefined;
  message: { senderRole?: string; scope?: string; senderParticipantId?: string };
  /** When known, the participant id of `senderIdentity`. */
  identityParticipantId?: string | null;
}): boolean {
  const kind = senderKind(opts.senderIdentity);
  if (kind === 'server') return true;
  if (kind === 'teacher') return String(opts.message.senderRole || '') === 'TEACHER';
  return false;
}

export type SignalPacket =
  | { v: 1; type: 'hand'; raised: boolean; participantId: string }
  | { v: 1; type: 'draw-req'; on: boolean; participantId: string }
  /** Draw permission granted/ended (server only): applied locally, no /state refetch. */
  | { v: 1; type: 'draw-allow'; on: boolean; participantId: string; identity: string; name: string; until: number };

export function decodeSignalPacket(raw: unknown): SignalPacket | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.v !== 1) return null;
  if (
    o.type === 'hand' &&
    typeof o.raised === 'boolean' &&
    typeof o.participantId === 'string' &&
    o.participantId.length >= 1 &&
    o.participantId.length <= 64
  ) {
    return { v: 1, type: 'hand', raised: o.raised, participantId: o.participantId };
  }
  if (
    o.type === 'draw-req' &&
    typeof o.on === 'boolean' &&
    typeof o.participantId === 'string' &&
    o.participantId.length >= 1 &&
    o.participantId.length <= 64
  ) {
    return { v: 1, type: 'draw-req', on: o.on, participantId: o.participantId };
  }
  if (
    o.type === 'draw-allow' &&
    typeof o.on === 'boolean' &&
    typeof o.participantId === 'string' &&
    o.participantId.length >= 1 &&
    o.participantId.length <= 64 &&
    typeof o.identity === 'string' &&
    o.identity.length <= 128 &&
    typeof o.name === 'string' &&
    o.name.length <= 200 &&
    typeof o.until === 'number' &&
    Number.isFinite(o.until)
  ) {
    return { v: 1, type: 'draw-allow', on: o.on, participantId: o.participantId, identity: o.identity, name: o.name, until: o.until };
  }
  return null;
}

/**
 * Hand / draw-request: from the server or the teacher only (students raise a
 * hand through POST /hand; the server pushes it). Mute is not on this topic.
 */
export function signalPacketTrusted(
  packet: SignalPacket,
  senderIdentity: string | null | undefined,
  _selfParticipantId?: string | null
): boolean {
  const kind = senderKind(senderIdentity);
  // A draw permission only ever comes from the server (never self-granted).
  if (packet.type === 'draw-allow') return kind === 'server';
  return kind === 'server' || kind === 'teacher';
}

type Holder = { participantId: string; identity: string; name: string; until: number };

/** Apply a draw-allow push: holder list, `me.canDraw`, and the single-holder back-compat field. */
export function applyDrawAllowPush<
  T extends {
    me: { id: string; canDraw?: boolean } | null;
    drawHolders?: Holder[];
    drawHolder?: Holder | null;
  },
>(state: T, push: { on: boolean; participantId: string; identity: string; name: string; until: number }): T {
  const others = (state.drawHolders ?? (state.drawHolder ? [state.drawHolder] : [])).filter(
    (h) => h.participantId !== push.participantId
  );
  const holders = push.on
    ? [...others, { participantId: push.participantId, identity: push.identity, name: push.name, until: push.until }]
    : others;
  const me = state.me?.id === push.participantId ? { ...state.me, canDraw: push.on } : state.me;
  const mine = state.me ? holders.find((h) => h.participantId === state.me!.id) : undefined;
  return { ...state, me, drawHolders: holders, drawHolder: mine ?? holders[0] ?? null };
}

export function applyHandPush<
  T extends {
    me: { id: string; handRaised?: boolean } | null;
    admitted?: { id: string; handRaised?: boolean }[];
    raisedHands?: string[];
  },
>(state: T, participantId: string, raised: boolean): T {
  const me = state.me?.id === participantId ? { ...state.me, handRaised: raised } : state.me;
  // Dec 8 class night: 5 crash reports ("e.admitted.map") came from a hand
  // signal arriving while the page held a state without the roster (a
  // partial or error /state). Never assume the list is there.
  const admitted = (state.admitted ?? []).map((p) => (p.id === participantId ? { ...p, handRaised: raised } : p));
  const set = new Set(state.raisedHands ?? admitted.filter((p) => p.handRaised).map((p) => p.id));
  if (raised) set.add(participantId);
  else set.delete(participantId);
  return { ...state, me, admitted, raisedHands: [...set] };
}

export function applyDrawReqPush<
  T extends {
    me: { id: string; drawRequested?: boolean } | null;
    admitted?: { id: string; drawRequested?: boolean }[];
    drawRequestCount?: number;
  },
>(state: T, participantId: string, on: boolean): T {
  const me = state.me?.id === participantId ? { ...state.me, drawRequested: on } : state.me;
  const admitted = (state.admitted ?? []).map((p) => (p.id === participantId ? { ...p, drawRequested: on } : p));
  return { ...state, me, admitted, drawRequestCount: admitted.filter((p) => p.drawRequested).length };
}

/**
 * Screen-draw overlay: server or teacher packets only. A student's points are
 * relayed by the server after it checked the draw permission and that the
 * stroke is theirs (lib/drawServer appendPoints), with `by` and `name` set by
 * the server.
 */
export function drawPacketTrusted(opts: {
  senderIdentity: string | null | undefined;
  packet: { t: string; by?: string };
}): boolean {
  const kind = senderKind(opts.senderIdentity);
  return kind === 'server' || kind === 'teacher';
}
