/**
 * Microphone and speaker choice (Dec 4, #109 C).
 *
 * - The user can pick a mic and (where the browser can route audio) a
 *   speaker; the choice is "pinned" and kept on this device.
 * - Without a pinned choice, plugging in a headset (wired, USB or Bluetooth)
 *   switches mic and speaker to it, and unplugging goes back to the default.
 *   Phones route by themselves (the OS follows the headset), so this only
 *   acts where the browser lists several devices.
 *
 * The mic choice is part of the voice key (voiceProcessor.voiceKey), so a
 * change republishes the mic through the noise-removal chain, never a raw
 * device swap that would drop the clean-up.
 */

export type AudioPick = { id: string; pinned: boolean };
type Kind = 'audioinput' | 'audiooutput';

const KEYS: Record<Kind, string> = { audioinput: 'egurukul.audioIn', audiooutput: 'egurukul.audioOut' };
const picks: Record<Kind, AudioPick | null> = { audioinput: null, audiooutput: null };
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === 'undefined') return;
  loaded = true;
  for (const k of Object.keys(KEYS) as Kind[]) {
    try {
      const raw = localStorage.getItem(KEYS[k]);
      const v = raw ? (JSON.parse(raw) as AudioPick) : null;
      if (v && typeof v.id === 'string' && v.pinned) picks[k] = { id: v.id, pinned: true };
    } catch {
      /* storage blocked */
    }
  }
}

export function audioPick(kind: Kind): AudioPick | null {
  load();
  return picks[kind];
}

/** id '' = back to the system default (unpinned). */
export function setAudioPick(kind: Kind, id: string, pinned: boolean): void {
  load();
  const next = id ? { id, pinned } : null;
  if (JSON.stringify(next) === JSON.stringify(picks[kind])) return;
  picks[kind] = next;
  try {
    if (next?.pinned) localStorage.setItem(KEYS[kind], JSON.stringify(next));
    else localStorage.removeItem(KEYS[kind]);
  } catch {
    /* storage blocked */
  }
  listeners.forEach((fn) => fn());
}

export function onAudioPick(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Part of the voice key: a new mic choice republishes the mic. */
export function micDeviceKey(): string {
  return audioPick('audioinput')?.id ?? '';
}

const HEADSET_RE = /head(set|phone)|earphone|ear ?buds?|airpods|bluetooth|hands-?free|\bbt\b|buds/i;
export const isHeadsetLabel = (label: string) => HEADSET_RE.test(label || '');

/** Can this browser send audio to a chosen speaker? */
export function canPickSpeaker(): boolean {
  return typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
}

export type AudioDevice = { id: string; label: string };
export async function listAudioDevices(): Promise<{ inputs: AudioDevice[]; outputs: AudioDevice[] }> {
  const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
  if (!md?.enumerateDevices) return { inputs: [], outputs: [] };
  const all = await md.enumerateDevices().catch(() => [] as MediaDeviceInfo[]);
  const pick = (k: Kind) =>
    all
      .filter((d) => d.kind === k && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
      .map((d, i) => ({ id: d.deviceId, label: d.label || (k === 'audioinput' ? `Microphone ${i + 1}` : `Speaker ${i + 1}`) }));
  return { inputs: pick('audioinput'), outputs: pick('audiooutput') };
}

/**
 * What to use after the device list changed (pure; unit-tested): a newly
 * connected headset wins unless the user pinned a device; a vanished
 * automatic pick falls back to the default ('').
 */
export function followHeadset(
  before: AudioDevice[],
  after: AudioDevice[],
  current: AudioPick | null
): string | null {
  if (current?.pinned) return after.some((d) => d.id === current.id) ? null : '';
  const had = new Set(before.map((d) => d.id));
  const fresh = after.find((d) => !had.has(d.id) && isHeadsetLabel(d.label));
  if (fresh) return fresh.id === current?.id ? null : fresh.id;
  if (current && !after.some((d) => d.id === current.id)) return '';
  return null;
}

/**
 * Watch for headsets being plugged in or removed. `applyOutput` routes
 * playback (room.switchActiveDevice('audiooutput', id)); the mic follows via
 * the voice key. Returns a stop function.
 */
export function watchHeadsets(applyOutput: (id: string) => void): () => void {
  const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
  if (!md?.addEventListener) return () => undefined;
  let last: { inputs: AudioDevice[]; outputs: AudioDevice[] } | null = null;
  let stopped = false;
  void listAudioDevices().then((l) => {
    last = l;
  });
  const onChange = async () => {
    const now = await listAudioDevices();
    if (stopped) return;
    const prev = last;
    last = now;
    if (!prev) return;
    const mic = followHeadset(prev.inputs, now.inputs, audioPick('audioinput'));
    if (mic !== null) setAudioPick('audioinput', mic, false);
    if (canPickSpeaker()) {
      const out = followHeadset(prev.outputs, now.outputs, audioPick('audiooutput'));
      if (out !== null) {
        setAudioPick('audiooutput', out, false);
        applyOutput(out || 'default');
      }
    }
  };
  md.addEventListener('devicechange', onChange);
  return () => {
    stopped = true;
    md.removeEventListener('devicechange', onChange);
  };
}
