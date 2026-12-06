/**
 * YouTube "watch together" server side (Dec 6). One small JSON state per
 * class in Redis; every change goes to the whole class at once as a `yt`
 * data packet (server-sent, so students trust it) and /state carries it for
 * students who join later. See lib/youtubeLogic.ts.
 */
import { ensureRedis } from './redis';
import { livekitRoomNameForCode, sendRoomData } from './livekit';
import { nudgeRoomState } from './roomNudge';
import { YT_TOPIC, decodeYtState, ytViewAt, type YtState, type YtView } from './youtubeLogic';

const TTL_S = 6 * 60 * 60;
export const ytKey = (code: string) => `room:${code}:yt`;

/** The class's video, or null (none, or left over from an earlier session). */
export async function readYt(code: string, session: string): Promise<YtState | null> {
  try {
    const s = decodeYtState(await (await ensureRedis()).get(ytKey(code)));
    return s && s.session === session ? s : null;
  } catch {
    return null;
  }
}

async function broadcast(code: string, v: YtView | null) {
  const roomName = await livekitRoomNameForCode(code);
  if (roomName) await sendRoomData(roomName, { t: 'yt', v }, { topic: YT_TOPIC });
}

export async function writeYt(code: string, s: YtState) {
  await (await ensureRedis()).set(ytKey(code), JSON.stringify(s), 'EX', TTL_S);
  await broadcast(code, ytViewAt(s, Date.now()));
  nudgeRoomState(code, 'all');
}

export async function clearYt(code: string) {
  const r = await ensureRedis();
  const had = await r.del(ytKey(code));
  if (had) {
    await broadcast(code, null);
    nudgeRoomState(code, 'all');
  }
}
