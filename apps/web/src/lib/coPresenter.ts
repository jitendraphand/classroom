/**
 * Staff meeting co-presenter (Dec 11 Part 5). Owner's rules:
 *
 * - Strictly one co-presenter at a time (Room.coPresenterId).
 * - The presenter (the room's teacher) picks or changes the co-presenter at
 *   any time once the meeting runs.
 * - The co-presenter can share the screen, mute / unmute / lock mics, remove
 *   people, and pass the role to someone else (which takes it from them).
 * - Only the presenter ends the meeting; nobody can remove the presenter.
 *
 * The co-presenter is an ordinary joiner seat (role STUDENT) with more rights;
 * classes never have one.
 */
import { prisma } from './db';
import { getStudentParticipant, getTeacherSession } from './auth';
import { ensureRedis, keys } from './redis';
import {
  CO_PRESENTER_SOURCES,
  livekitRoomName,
  publishPermission,
  pushStudentPermissions,
  roomServiceFor,
  withPermissionRetry,
} from './livekit';
import { nudgeRoomState, pushMuteState } from './roomNudge';
import { TrackSource } from 'livekit-server-sdk';

export type MeetingRoom = {
  id: string;
  code: string;
  sessionId: string;
  teacherId: string;
  status: string;
  staffMeeting: boolean;
  coPresenterId: string | null;
};

export type Controller =
  | { by: 'presenter' }
  | { by: 'co'; participantId: string; identity: string };

/**
 * Who may run the room: the owner teacher (any room), or the staff meeting's
 * co-presenter (an admitted seat whose id is Room.coPresenterId). Null for
 * everyone else.
 */
export async function roomController(room: MeetingRoom): Promise<Controller | null> {
  const teacher = await getTeacherSession();
  if (teacher && teacher.id === room.teacherId) return { by: 'presenter' };
  if (!room.staffMeeting || !room.coPresenterId) return null;
  const me = await getStudentParticipant();
  if (!me || me.roomId !== room.id || me.id !== room.coPresenterId || me.status !== 'ADMITTED') return null;
  return { by: 'co', participantId: me.id, identity: me.livekitIdentity };
}

/** Pure: may `who` make `target` the co-presenter (or clear it with null)? */
export function mayChooseCoPresenter(
  who: Controller,
  current: string | null,
  target: string | null
): { ok: true } | { ok: false; error: string } {
  if (who.by === 'presenter') return { ok: true };
  // The co-presenter may pass the role on or step down; both end their own role.
  if (who.participantId !== current) return { ok: false, error: 'Only the presenter or the co-presenter can do this.' };
  void target;
  return { ok: true };
}

/** Pure: may `who` remove `targetId` from the meeting? Nobody removes the presenter (not a STUDENT seat). */
export function mayRemove(who: Controller, targetId: string): boolean {
  // The co-presenter does not remove themselves through Remove (they Leave or step down).
  return !(who.by === 'co' && who.participantId === targetId);
}

async function setSeatMeta(roomName: string, identity: string, meta: Record<string, unknown>) {
  const svc = await roomServiceFor(roomName);
  await withPermissionRetry(async () => {
    const list = await svc.listParticipants(roomName);
    const p = list.find((x) => x.identity === identity);
    if (!p) return null;
    let prev: Record<string, unknown> = {};
    try {
      prev = p.metadata ? JSON.parse(p.metadata) : {};
    } catch {
      /* keep empty */
    }
    return svc.updateParticipant(roomName, identity, { metadata: JSON.stringify({ ...prev, ...meta }) });
  }).catch((e) => console.warn('co-presenter metadata', e instanceof Error ? e.message : e));
}

/** Stop a seat's screen share at the SFU (presenter's "Stop their share", or the role ending). */
export async function stopSeatShare(room: { code: string; sessionId: string }, identity: string) {
  const roomName = livekitRoomName(room.code, room.sessionId);
  const svc = await roomServiceFor(roomName);
  try {
    const list = await svc.listParticipants(roomName);
    const p = list.find((x) => x.identity === identity);
    for (const t of p?.tracks ?? []) {
      if (!t.sid || t.muted) continue;
      if (t.source === TrackSource.SCREEN_SHARE || t.source === TrackSource.SCREEN_SHARE_AUDIO) {
        await withPermissionRetry(() => svc.mutePublishedTrack(roomName, identity, t.sid!, true));
      }
    }
  } catch (e) {
    console.warn('stop seat share', e instanceof Error ? e.message : e);
  }
}

/**
 * Make `targetId` the one co-presenter (or nobody with null). The previous
 * co-presenter goes back to an ordinary seat: muted (student mic rules), no
 * screen share. The new one gets camera, mic and screen share at once.
 */
export async function setCoPresenter(room: MeetingRoom, targetId: string | null): Promise<{ coPresenterId: string | null }> {
  const prevId = room.coPresenterId;
  if (prevId === targetId) return { coPresenterId: prevId };
  // Compare-and-set keeps "one at a time" strict when two people click at once.
  const res = await prisma.room.updateMany({
    where: { id: room.id, coPresenterId: prevId },
    data: { coPresenterId: targetId },
  });
  if (res.count !== 1) throw new Error('changed');

  const ids = [prevId, targetId].filter((x): x is string => !!x);
  const seats = ids.length
    ? await prisma.participant.findMany({ where: { id: { in: ids }, roomId: room.id }, select: { id: true, livekitIdentity: true } })
    : [];
  const prev = seats.find((s) => s.id === prevId);
  const next = seats.find((s) => s.id === targetId);
  const roomName = livekitRoomName(room.code, room.sessionId);
  const redis = await ensureRedis();

  if (prev) {
    await prisma.participant.update({ where: { id: prev.id }, data: { mutedByTeacher: true } });
    await redis.sadd(keys.muted(room.code), prev.id);
    await stopSeatShare(room, prev.livekitIdentity);
    // Back to student rules (the context now has the new co-presenter, not them).
    await pushStudentPermissions(room.code, [{ identity: prev.livekitIdentity, allowMic: false, allowCamera: true }], { room });
    await setSeatMeta(roomName, prev.livekitIdentity, { coPresenter: false, mutedByTeacher: true });
    pushMuteState(room.code, room.sessionId, [prev.livekitIdentity], true);
  }
  if (next) {
    await prisma.participant.update({ where: { id: next.id }, data: { mutedByTeacher: false } });
    await redis.srem(keys.muted(room.code), next.id);
    const svc = await roomServiceFor(roomName);
    await withPermissionRetry(() =>
      svc.updateParticipant(roomName, next.livekitIdentity, {
        permission: { ...publishPermission(CO_PRESENTER_SOURCES), canSubscribe: true, canPublishData: false },
      })
    ).catch((e) => console.warn('co-presenter grant', e instanceof Error ? e.message : e));
    await setSeatMeta(roomName, next.livekitIdentity, { coPresenter: true, mutedByTeacher: false });
    pushMuteState(room.code, room.sessionId, [next.livekitIdentity], false);
  }
  nudgeRoomState(room.code, 'all');
  return { coPresenterId: targetId };
}
