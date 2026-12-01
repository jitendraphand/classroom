/** Class mic rule storage (Redis, per class session). Rules: lib/micRules.ts. */
import { ensureRedis, keys } from './redis';
import { DEFAULT_MIC_RULE, decodeMicRule, encodeMicRule, type MicRule } from './micRules';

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
