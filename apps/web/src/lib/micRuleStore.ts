/** Class mic rule storage (Redis, per class session). Rules: lib/micRules.ts. */
import { ensureRedis, keys } from './redis';
import { DEFAULT_MIC_RULE, decodeMicRule, effectiveMicRule, encodeMicRule, type MicRule } from './micRules';
import { decodeYtState, ytKey } from './youtubeLogic';

const TTL_S = 24 * 60 * 60;

export async function getMicRule(code: string, sessionId: string): Promise<MicRule> {
  try {
    const r = await ensureRedis();
    return decodeMicRule(await r.get(keys.micRule(code)), sessionId);
  } catch {
    return DEFAULT_MIC_RULE;
  }
}

export async function setMicRule(code: string, sessionId: string, rule: MicRule): Promise<void> {
  const r = await ensureRedis();
  await r.set(keys.micRule(code), encodeMicRule(sessionId, rule), 'EX', TTL_S);
}

/** A YouTube video of this class session shows on the stage now. */
export async function videoShowing(code: string, sessionId: string): Promise<boolean> {
  try {
    const s = decodeYtState(await (await ensureRedis()).get(ytKey(code)));
    return !!s && s.session === sessionId;
  } catch {
    return false;
  }
}

/** The rule that applies now: the stored one, or "only the teacher" while a video shows (Dec 14). */
export async function getEffectiveMicRule(code: string, sessionId: string): Promise<MicRule> {
  const [rule, video] = await Promise.all([getMicRule(code, sessionId), videoShowing(code, sessionId)]);
  return effectiveMicRule(rule, video);
}
