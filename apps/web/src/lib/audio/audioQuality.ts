/**
 * Microphone send quality (Dec 4, #109 B). The teacher's voice is what every
 * student listens to all class: Opus at 48 kbps (wideband speech with room
 * to spare; RED redundancy stays on for the teacher). Students stay at the
 * speech preset. Both are marked high priority so, on a tight uplink, the
 * browser and the SFU keep audio flowing before video.
 */
import { AudioPresets, type AudioPreset } from 'livekit-client';

export const TEACHER_VOICE_BPS = 48_000;

export function micAudioPreset(isTeacher: boolean): AudioPreset {
  return isTeacher
    ? { maxBitrate: TEACHER_VOICE_BPS, priority: 'high' }
    : { maxBitrate: AudioPresets.speech.maxBitrate, priority: 'high' };
}
