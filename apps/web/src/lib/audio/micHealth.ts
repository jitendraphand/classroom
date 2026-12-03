/**
 * Own-mic health (Dec 4, #109 A/D).
 *
 * After an unmute the mic button shows "connecting" until the first audio
 * packets actually leave (RTCRtpSender stats), so nobody starts talking into
 * a mic that is not sending yet; the time it took is kept (target: under
 * 0.2 s on a computer, 0.4 s on a phone). While live, loss / jitter / round
 * trip are sampled every few seconds and shown under the mic options.
 */
import type { LocalAudioTrack } from 'livekit-client';

export type MicSendState = 'off' | 'connecting' | 'live';
export type MicHealth = {
  state: MicSendState;
  /** Unmute → first packet sent, ms (last unmute). */
  unmuteMs: number | null;
  /** Packet loss seen by the server, %. */
  lossPct: number | null;
  jitterMs: number | null;
  rttMs: number | null;
};

let health: MicHealth = { state: 'off', unmuteMs: null, lossPct: null, jitterMs: null, rttMs: null };
let snapshot = JSON.stringify(health);
const listeners = new Set<() => void>();
const set = (patch: Partial<MicHealth>) => {
  health = { ...health, ...patch };
  const next = JSON.stringify(health);
  if (next === snapshot) return;
  snapshot = next;
  listeners.forEach((fn) => fn());
};

export const micHealth = (): MicHealth => health;
export const micHealthSnapshot = (): string => snapshot;
export function onMicHealth(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Targets for "good" unmute latency. */
export const UNMUTE_TARGET_MS = { desktop: 200, phone: 400 } as const;

type Stats = { packetsSent: number | null; lossPct: number | null; jitterMs: number | null; rttMs: number | null };

/** Pull what we need out of an RTCStatsReport (pure; unit-tested). */
export function readSenderStats(report: Iterable<Record<string, unknown>>): Stats {
  let packetsSent: number | null = null;
  let lossPct: number | null = null;
  let jitterMs: number | null = null;
  let rttMs: number | null = null;
  for (const s of report) {
    if (s.type === 'outbound-rtp' && s.kind === 'audio' && typeof s.packetsSent === 'number') {
      packetsSent = (packetsSent ?? 0) + s.packetsSent;
    }
    if (s.type === 'remote-inbound-rtp' && s.kind === 'audio') {
      if (typeof s.fractionLost === 'number') lossPct = Math.round(s.fractionLost * 1000) / 10;
      if (typeof s.jitter === 'number') jitterMs = Math.round(s.jitter * 1000);
      if (typeof s.roundTripTime === 'number') rttMs = Math.round(s.roundTripTime * 1000);
    }
  }
  return { packetsSent, lossPct, jitterMs, rttMs };
}

let watchId = 0;

/**
 * Follow one unmute of `track` (published, unmuted). `since` = when the user
 * asked to unmute (performance.now()). Stops on its own when the track is
 * muted or ended, or when the next watch starts.
 */
export function watchMicSend(track: LocalAudioTrack, since: number): void {
  const id = ++watchId;
  set({ state: 'connecting' });
  let base: number | null = null;
  const t0 = since;
  const stillMine = () => id === watchId && !track.isMuted && track.mediaStreamTrack?.readyState === 'live';
  const tick = async (fast: boolean) => {
    if (!stillMine()) return;
    let st: Stats | null = null;
    try {
      const sender = track.sender;
      if (sender) st = readSenderStats((await sender.getStats()).values() as Iterable<Record<string, unknown>>);
    } catch {
      /* stats unavailable */
    }
    if (!stillMine()) return;
    if (st && st.packetsSent !== null) {
      if (base === null) base = st.packetsSent;
      if (health.state === 'connecting' && st.packetsSent > base) {
        set({ state: 'live', unmuteMs: Math.max(0, Math.round(performance.now() - t0)) });
      }
      if (!fast) set({ lossPct: st.lossPct, jitterMs: st.jitterMs, rttMs: st.rttMs });
    }
    // DTX sends little during silence; after 3 s call it live anyway.
    if (health.state === 'connecting' && performance.now() - t0 > 3000) set({ state: 'live' });
    window.setTimeout(() => void tick(health.state === 'connecting'), health.state === 'connecting' ? 40 : 3000);
  };
  void tick(true);
}

export function micSendOff(): void {
  watchId++;
  set({ state: 'off' });
}

/** One line for the mic options panel. */
export function describeMicHealth(h: MicHealth): string | null {
  if (h.state === 'off') return h.unmuteMs !== null ? `Last unmute took ${h.unmuteMs} ms.` : null;
  if (h.state === 'connecting') return 'Connecting your microphone…';
  const parts = [h.unmuteMs !== null ? `unmute ${h.unmuteMs} ms` : null];
  if (h.lossPct !== null) parts.push(`loss ${h.lossPct}%`);
  if (h.jitterMs !== null) parts.push(`jitter ${h.jitterMs} ms`);
  if (h.rttMs !== null) parts.push(`delay ${h.rttMs} ms`);
  const good = (h.lossPct ?? 0) < 3 && (h.jitterMs ?? 0) < 40 && (h.rttMs ?? 0) < 400;
  return `${good ? 'Sending well' : 'Weak connection'}: ${parts.filter(Boolean).join(' · ')}`;
}
