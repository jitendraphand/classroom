import { requireAdminApi } from '@/lib/adminGuard';
import { isObserverIdentityForAdmin } from '@/lib/adminObservers';
import { getLiveClass } from '@/lib/liveClasses';
import { mediaUrlForRoom } from '@/lib/livekit';
import { hasPrivilege } from '@/lib/privileges';
import { jsonError, jsonOk } from '@/lib/response';
import { beatStaffTalk, endStaffTalk, readStaffTalk, startStaffTalk } from '@/lib/staffTalk';
import { parseTalkMode, talkInUseMessage, type StaffTalk } from '@/lib/staffTalkLogic';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function normalize(code: string) {
  return decodeURIComponent(code).trim().toUpperCase();
}

function view(t: StaffTalk | null, adminId: string) {
  return t ? { mine: t.adminId === adminId, adminName: t.adminName, mode: t.mode, since: t.startedAt } : null;
}

/**
 * Admin / sub-admin mic in the live observe view (Dec 6, #115).
 * GET: who is talking (for "In use by …") and whether you may.
 * POST { action: 'start', mode: 'class'|'private', observerIdentity } → voice token;
 *      { action: 'beat', spoke } keeps it (ends after 10 min idle);
 *      { action: 'end' }.
 * Needs Monitor live classes, plus Speak in class to talk.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { res, admin } = await requireAdminApi('monitorLive');
  if (res) return res;
  const code = normalize((await params).code);
  const talk = await readStaffTalk(code);
  return jsonOk({ talk: view(talk, admin.id), canSpeak: hasPrivilege(admin.privileges, admin.kind, 'speakInClass') });
}

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { res, admin } = await requireAdminApi('monitorLive');
  if (res) return res;
  if (!hasPrivilege(admin.privileges, admin.kind, 'speakInClass')) {
    return jsonError('You do not have the "Speak in class" privilege. Ask the system administrator.', 403);
  }
  const code = normalize((await params).code);
  const body = (await req.json().catch(() => null)) as { action?: unknown; mode?: unknown; observerIdentity?: unknown; spoke?: unknown } | null;
  const d = await getLiveClass(code);
  const who = { id: admin.id, name: admin.name, email: admin.email };
  if (!d) {
    // Class over: drop any talk of ours.
    if (body?.action === 'end') return jsonOk({ ended: true });
    return jsonError('This class is not live.', 404);
  }
  if (body?.action === 'end') {
    await endStaffTalk({ code, roomName: d.roomName, admin: who, reason: 'ended' });
    return jsonOk({ ended: true });
  }
  if (body?.action === 'beat') {
    const r = await beatStaffTalk({ code, roomName: d.roomName, admin: who, spoke: body.spoke === true });
    return jsonOk(r.active ? { active: true } : { active: false, reason: r.reason });
  }
  if (body?.action !== 'start') return jsonError('Unknown action');
  const mode = parseTalkMode(body.mode);
  if (!mode) return jsonError('mode must be "class" or "private"');
  const observerIdentity = String(body.observerIdentity ?? '');
  if (!isObserverIdentityForAdmin(observerIdentity, admin.id)) return jsonError('Open the class first (observer connection missing).', 400);
  const r = await startStaffTalk({ code, roomName: d.roomName, admin: who, mode, observerIdentity });
  if (!r.ok) {
    return jsonError(r.talk ? talkInUseMessage(r.talk) : 'Someone else is speaking in this class.', r.status, { talk: view(r.talk ?? null, admin.id) });
  }
  return jsonOk({
    token: r.token,
    identity: r.talk.voiceIdentity,
    serverUrl: await mediaUrlForRoom(d.roomName, req),
    talk: view(r.talk, admin.id),
  });
}
