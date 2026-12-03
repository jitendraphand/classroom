'use client';

/**
 * Audio routing inside the class (Dec 4, #109 B/C): the chosen speaker,
 * following headsets as they are plugged in or out, and (teacher) levelling
 * of loud student voices. Renders nothing.
 */
import { useEffect } from 'react';
import { useRoomContext } from '@livekit/components-react';
import { audioPick, canPickSpeaker, onAudioPick, watchHeadsets } from '@/lib/audio/audioDevices';
import { freshLevel, levelStep, type LevelState } from '@/lib/audio/levelling';

export function AudioRouting({ isTeacher }: { isTeacher: boolean }) {
  const room = useRoomContext();

  // Speaker: the saved choice now, and whenever it changes.
  useEffect(() => {
    if (!room || !canPickSpeaker()) return;
    const apply = () => {
      const id = audioPick('audiooutput')?.id || 'default';
      void room.switchActiveDevice('audiooutput', id).catch(() => undefined);
    };
    apply();
    const off = onAudioPick(apply);
    const stop = watchHeadsets(() => undefined); // the pick change above routes it
    return () => {
      off();
      stop();
    };
  }, [room]);

  // Teacher: turn loud students down towards a common level.
  useEffect(() => {
    if (!room || !isTeacher) return;
    const states = new Map<string, LevelState>();
    const t = window.setInterval(() => {
      for (const p of room.remoteParticipants.values()) {
        if (!p.identity.startsWith('student_')) continue;
        const prev = states.get(p.identity) ?? freshLevel();
        const next = levelStep(prev, p.audioLevel, p.isSpeaking);
        states.set(p.identity, next);
        if (Math.abs(next.gain - prev.gain) >= 0.03 || (prev.avg === null && next.avg !== null)) {
          try {
            p.setVolume(next.gain);
          } catch {
            /* track not attached yet */
          }
        }
      }
    }, 250);
    return () => window.clearInterval(t);
  }, [room, isTeacher]);

  return null;
}
