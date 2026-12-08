/**
 * Server side of an admin talking in a live class (Dec 6, #115): the Redis
 * lock (one talk per class, no takeover), the voice token, telling the
 * teacher, idle end and the audit trail. Rules in staffTalkLogic.ts.
 */
import { AccessToken, TrackSource } from 'livekit-server-sdk';
import { recordAudit } from './auditLog';
import { listActiveObservers } from './adminObservers';
import { ensureRedis, keys } from './redis';
import { removeLiveKitParticipant, roomServiceFor, sendRoomData, signerFor } from './livekit';
import { nudgeRoomState } from './roomNudge';
import { SIGNAL_TOPIC } from './realtimePackets';
import {
  decodeStaffTalk,
  staffVoiceIdentity,
  TALK_LEASE_S,
  talkIdle,
  type StaffTalk,
  type TalkMode,
} from './staffTalkLogic';

export type TalkAdmin = { id: string; name?: string | null; email: string };

export async function readStaffTalk(code: string): Promise<StaffTalk | null> {
  const r = await ensureRedis();
  return decodeStaffTalk(await r.get(keys.staffTalk(code)));
}

/** Voice-only token: publish the microphone, subscribe to nothing, visible (hidden tracks reach nobody). */
export async function createStaffVoiceToken(roomName: string, admin: TalkAdmin, mode: TalkMode, identity: string) {
  const signer = await signerFor(roomName);
  const at = new AccessToken(signer.key, signer.secret, {
    identity,
    name: admin.name || 'School admin',
    metadata: JSON.stringify({ role: 'STAFF', mode }),
    ttl: '15m',
  });
  at.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canPublishSources: [TrackSource.MICROPHONE],
    canPublishData: false,
    canSubscribe: false,
    canUpdateOwnMetadata: false,
    hidden: false,
  });
  return at.toJwt();
}

async function teacherIdentities(roomName: string): Promise<string[]> {
  try {
    const list = await (await roomServiceFor(roomName)).listParticipants(roomName);
    return list.map((p) => p.identity).filter((id) => id.startsWith('teacher_') && !id.endsWith('__screen'));
  } catch {
    return [];
  }
}

/** Tell only the teacher (never students) that a talk started / changed / ended. */
async function signalTeacher(code: string, roomName: string, talk: StaffTalk | null) {
  const dest = await teacherIdentities(roomName);
  if (dest.length) {
    await sendRoomData(
      roomName,
      talk
        ? { v: 1, type: 'staff-talk', on: true, mode: talk.mode, adminName: talk.adminName, voiceIdentity: talk.voiceIdentity, observerIdentity: talk.observerIdentity }
        : { v: 1, type: 'staff-talk', on: false },
      { topic: SIGNAL_TOPIC, destinationIdentities: dest }
    );
  }
  // Teacher: picks it up from /state too (reconnects). Students: the private
  // flag that hides the teacher's mic state from them.
  nudgeRoomState(code, 'all');
}

async function audit(admin: TalkAdmin, code: string, action: 'staff_talk_start' | 'staff_talk_end', detail: string) {
  await recordAudit({
    at: new Date().toISOString(),
    action,
    actorKind: 'admin',
    actorId: admin.id,
    actorName: admin.name || admin.email,
    actorEmail: admin.email,
    roomCode: code,
    detail,
  }).catch((e) => console.warn('audit staff talk', e instanceof Error ? e.message : e));
}

export type StartResult =
  | { ok: true; talk: StaffTalk; token: string }
  | { ok: false; status: number; error: string; talk?: StaffTalk };

/**
 * Start (or switch the mode of) this admin's talk. Refused while someone else
 * talks: no takeover.
 */
export async function startStaffTalk(opts: {
  code: string;
  roomName: string;
  admin: TalkAdmin;
  mode: TalkMode;
  observerIdentity: string;
  now?: number;
}): Promise<StartResult> {
  const r = await ensureRedis();
  const key = keys.staffTalk(opts.code);
  const now = opts.now ?? Date.now();
  const current = decodeStaffTalk(await r.get(key));
  if (current && current.adminId !== opts.admin.id) {
    return { ok: false, status: 409, error: 'busy', talk: current };
  }
  const voiceIdentity = current?.voiceIdentity ?? staffVoiceIdentity(opts.admin.id, crypto.randomUUID().replace(/-/g, '').slice(0, 10));
  const talk: StaffTalk = {
    adminId: opts.admin.id,
    adminName: opts.admin.name || opts.admin.email,
    mode: opts.mode,
    voiceIdentity,
    observerIdentity: opts.observerIdentity,
    startedAt: current?.startedAt ?? now,
    lastVoiceAt: now,
  };
  const value = JSON.stringify(talk);
  if (current) await r.set(key, value, 'EX', TALK_LEASE_S);
  else if ((await r.set(key, value, 'EX', TALK_LEASE_S, 'NX')) !== 'OK') {
    const other = decodeStaffTalk(await r.get(key));
    return { ok: false, status: 409, error: 'busy', talk: other ?? undefined };
  }
  const token = await createStaffVoiceToken(opts.roomName, opts.admin, opts.mode, voiceIdentity);
  await signalTeacher(opts.code, opts.roomName, talk);
  if (!current || current.mode !== opts.mode) await audit(opts.admin, opts.code, 'staff_talk_start', `mode=${opts.mode}`);
  return { ok: true, talk, token };
}

/** Heartbeat: keeps the lock; `spoke` = the admin's mic heard speech since the last beat. Ends when idle. */
export async function beatStaffTalk(opts: { code: string; roomName: string; admin: TalkAdmin; spoke: boolean; now?: number }) {
  const r = await ensureRedis();
  const key = keys.staffTalk(opts.code);
  const now = opts.now ?? Date.now();
  const t = decodeStaffTalk(await r.get(key));
  if (!t || t.adminId !== opts.admin.id) return { active: false as const, reason: 'gone' as const };
  const next = { ...t, lastVoiceAt: opts.spoke ? now : t.lastVoiceAt };
  if (talkIdle(next, now)) {
    await endStaffTalk({ ...opts, reason: 'idle' });
    return { active: false as const, reason: 'idle' as const };
  }
  await r.set(key, JSON.stringify(next), 'EX', TALK_LEASE_S);
  return { active: true as const, talk: next };
}

export async function endStaffTalk(opts: { code: string; roomName: string; admin: TalkAdmin; reason?: string }) {
  const r = await ensureRedis();
  const key = keys.staffTalk(opts.code);
  const t = decodeStaffTalk(await r.get(key));
  if (!t || t.adminId !== opts.admin.id) return false;
  await r.del(key);
  await removeLiveKitParticipant(opts.roomName, t.voiceIdentity);
  await signalTeacher(opts.code, opts.roomName, null);
  await audit(opts.admin, opts.code, 'staff_talk_end', `mode=${t.mode} reason=${opts.reason ?? 'ended'}`);
  return true;
}

/** Hidden observers other than the talking admin (teacher keeps sending them video). */
export async function otherObservers(code: string): Promise<string[]> {
  try {
    return (await listActiveObservers(code)).observers;
  } catch {
    return [];
  }
}

/** An admin voice connection may come back this fast (network blip / auto-reconnect) before the talk ends. */
export const VOICE_DROP_GRACE_MS = 8_000;

/**
 * Dec 8: the admin's voice connection left the class (LiveKit webhook). If it
 * does not come back within VOICE_DROP_GRACE_MS, end the talk and tell the
 * teacher at once, so a crashed or sleeping admin browser cannot keep the
 * teacher's microphone private (students not hearing the teacher) until the
 * 45 s lease and the teacher's 60 s state poll ran out.
 */
export function onStaffVoiceLeft(code: string, roomName: string, identity: string, graceMs = VOICE_DROP_GRACE_MS) {
  const t = setTimeout(() => {
    void (async () => {
      try {
        const r = await ensureRedis();
        const key = keys.staffTalk(code);
        const talk = decodeStaffTalk(await r.get(key));
        if (!talk || talk.voiceIdentity !== identity) return;
        try {
          const list = await (await roomServiceFor(roomName)).listParticipants(roomName);
          if (list.some((p) => p.identity === identity)) return; // back in time
        } catch {
          /* cannot list: the voice left, end it */
        }
        await r.del(key);
        await signalTeacher(code, roomName, null);
        await audit({ id: talk.adminId, name: talk.adminName, email: '' }, code, 'staff_talk_end', `mode=${talk.mode} reason=voice_dropped`);
      } catch (e) {
        console.warn('staff voice left', code, e instanceof Error ? e.message : e);
      }
    })();
  }, graceMs);
  t.unref?.();
}
