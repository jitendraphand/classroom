/**
 * Admin / sub-admin talking in a live class (Dec 6, #115). Pure rules, shared
 * by the server and the clients, unit-tested (tests/dec6p5.test.ts).
 *
 * - 'class': the admin's voice reaches everyone in the class.
 * - 'private': a two-way talk with the teacher only. The admin's voice goes
 *   to the teacher only; the teacher's microphone goes to the admin only
 *   (LiveKit track subscription permissions on both sides); students see
 *   nothing of it.
 * One talk per class at a time; nobody can take over; it ends by itself after
 * IDLE_MS without the admin speaking.
 */

export type TalkMode = 'class' | 'private';

export type StaffTalk = {
  adminId: string;
  adminName: string;
  mode: TalkMode;
  /** The admin's voice connection (publishes the microphone only). */
  voiceIdentity: string;
  /** The admin's hidden observer connection (hears the teacher). */
  observerIdentity: string;
  startedAt: number;
  /** Last time the admin's microphone picked up speech (idle end). */
  lastVoiceAt: number;
};

/** The lock lives this long without a heartbeat (closed tab, lost network). */
export const TALK_LEASE_S = 45;
export const TALK_HEARTBEAT_MS = 10_000;
/** Ends by itself after 10 minutes without the admin speaking. */
export const TALK_IDLE_MS = 10 * 60_000;
/** Teacher side: restrict the mic before switching it on (private talk). */
export const PRIVATE_UNMUTE_DELAY_MS = 600;

export const STAFF_VOICE_PREFIX = 'staffvoice_';

export function staffVoiceIdentity(adminId: string, nonce: string): string {
  return `${STAFF_VOICE_PREFIX}${adminId}_${nonce}`;
}

export function isStaffVoiceIdentity(identity: string | null | undefined): boolean {
  return !!identity && identity.startsWith(STAFF_VOICE_PREFIX);
}

export function parseTalkMode(v: unknown): TalkMode | null {
  return v === 'class' || v === 'private' ? v : null;
}

export function talkIdle(t: Pick<StaffTalk, 'lastVoiceAt'>, now = Date.now()): boolean {
  return now - t.lastVoiceAt >= TALK_IDLE_MS;
}

/** "In use by Asha (talking privately with the teacher)". */
export function talkInUseMessage(t: Pick<StaffTalk, 'adminName' | 'mode'>): string {
  return `In use by ${t.adminName} (${t.mode === 'private' ? 'talking privately with the teacher' : 'speaking to the class'}).`;
}

export function decodeStaffTalk(raw: string | null | undefined): StaffTalk | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Partial<StaffTalk>;
    const mode = parseTalkMode(o.mode);
    if (!mode || typeof o.adminId !== 'string' || typeof o.voiceIdentity !== 'string' || typeof o.observerIdentity !== 'string') return null;
    return {
      adminId: o.adminId,
      adminName: String(o.adminName || 'School admin'),
      mode,
      voiceIdentity: o.voiceIdentity,
      observerIdentity: o.observerIdentity,
      startedAt: Number(o.startedAt) || 0,
      lastVoiceAt: Number(o.lastVoiceAt) || Number(o.startedAt) || 0,
    };
  } catch {
    return null;
  }
}

/** What the teacher's /state carries (never sent to students). */
export type TeacherTalkView = { mode: TalkMode; adminName: string; voiceIdentity: string; observerIdentity: string; since: number };

export function teacherTalkView(t: StaffTalk | null): TeacherTalkView | null {
  return t ? { mode: t.mode, adminName: t.adminName, voiceIdentity: t.voiceIdentity, observerIdentity: t.observerIdentity, since: t.startedAt } : null;
}

/**
 * Teacher's own track permissions during a private talk: the talking admin
 * (voice + observer connection) gets everything; everyone else in the room,
 * and the other hidden observers, get every track but the microphone.
 */
export type TrackPermission = { participantIdentity: string; allowAll: boolean; allowedTrackSids?: string[] };

export function teacherPrivatePermissions(opts: {
  talk: Pick<TeacherTalkView, 'voiceIdentity' | 'observerIdentity'>;
  others: Iterable<string>;
  micSid: string | null | undefined;
  allSids: readonly string[];
}): TrackPermission[] {
  const nonMic = opts.allSids.filter((sid) => sid !== opts.micSid);
  const vip = new Set([opts.talk.voiceIdentity, opts.talk.observerIdentity]);
  const perms: TrackPermission[] = [...vip].sort().map((id) => ({ participantIdentity: id, allowAll: true }));
  for (const id of [...new Set(opts.others)].sort()) {
    if (vip.has(id)) continue;
    perms.push({ participantIdentity: id, allowAll: false, allowedTrackSids: nonMic });
  }
  return perms;
}

/**
 * Teacher mic after a private talk (Dec 8): on only if it was on before the
 * talk AND is still on. Ending a private talk never opens the teacher's mic
 * to the class by surprise, and a mute during the talk is kept.
 */
export function keptMicAfterPrivate(before: boolean, now: boolean): boolean {
  return before && now;
}
