'use client';

/**
 * Mic state on a video tile (Dec 1): muted / unmuted, and while the person is
 * speaking the bars move with their voice. Reads LiveKit's own state (track
 * mute, active-speaker updates and audio level), so it costs no extra media.
 * Works for the local participant (own tile) and remote ones.
 */
import { useEffect, useState } from 'react';
import { useRoomContext } from '@livekit/components-react';
import { ParticipantEvent, RoomEvent, Track, type Participant } from 'livekit-client';
import { IconMicOff } from '@/components/ui/Icons';
import { cn } from '@/lib/cn';

export type MicView = { on: boolean; speaking: boolean; level: number };

/** Mic on = a published, unmuted microphone. */
export function micViewOf(p: Pick<Participant, 'getTrackPublication' | 'isSpeaking' | 'audioLevel'> | null | undefined): MicView {
  if (!p) return { on: false, speaking: false, level: 0 };
  const pub = p.getTrackPublication(Track.Source.Microphone);
  const on = !!pub && !pub.isMuted;
  return { on, speaking: on && p.isSpeaking, level: on ? Math.max(0, Math.min(1, p.audioLevel || 0)) : 0 };
}

function useParticipant(identity: string | null | undefined): Participant | null {
  const room = useRoomContext();
  const [p, setP] = useState<Participant | null>(null);
  useEffect(() => {
    if (!identity) {
      setP(null);
      return;
    }
    const find = () => {
      const local = room.localParticipant;
      setP(local && local.identity === identity ? local : room.remoteParticipants.get(identity) ?? null);
    };
    find();
    room.on(RoomEvent.ParticipantConnected, find);
    room.on(RoomEvent.ParticipantDisconnected, find);
    room.on(RoomEvent.Connected, find);
    return () => {
      room.off(RoomEvent.ParticipantConnected, find);
      room.off(RoomEvent.ParticipantDisconnected, find);
      room.off(RoomEvent.Connected, find);
    };
  }, [room, identity]);
  return p;
}

export function useMicView(identity: string | null | undefined): MicView {
  const p = useParticipant(identity);
  const [view, setView] = useState<MicView>(() => micViewOf(p));
  useEffect(() => {
    if (!p) {
      setView({ on: false, speaking: false, level: 0 });
      return;
    }
    let timer: number | null = null;
    const read = () =>
      setView((cur) => {
        const next = micViewOf(p);
        const level = Math.round(next.level * 10) / 10;
        return cur.on === next.on && cur.speaking === next.speaking && cur.level === level ? cur : { ...next, level };
      });
    // Levels change while speaking: sample them a few times a second, only then.
    const onSpeaking = (speaking: boolean) => {
      read();
      if (speaking && timer === null) timer = window.setInterval(read, 150);
      if (!speaking && timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    read();
    const evs = [ParticipantEvent.TrackMuted, ParticipantEvent.TrackUnmuted, ParticipantEvent.TrackPublished, ParticipantEvent.TrackUnpublished, ParticipantEvent.LocalTrackPublished, ParticipantEvent.LocalTrackUnpublished] as const;
    evs.forEach((e) => p.on(e, read));
    p.on(ParticipantEvent.IsSpeakingChanged, onSpeaking);
    if (p.isSpeaking) onSpeaking(true);
    return () => {
      evs.forEach((e) => p.off(e, read));
      p.off(ParticipantEvent.IsSpeakingChanged, onSpeaking);
      if (timer !== null) window.clearInterval(timer);
    };
  }, [p]);
  return view;
}

/** Corner badge for a video tile. `identity` null hides it. */
export function MicBadge({ identity, className }: { identity: string | null | undefined; className?: string }) {
  const v = useMicView(identity);
  if (!identity) return null;
  const label = !v.on ? 'Mic off' : v.speaking ? 'Speaking' : 'Mic on';
  // Three bars that grow with the voice level while speaking.
  const bars = [0.55, 1, 0.7].map((k) => (v.speaking ? Math.max(0.25, Math.min(1, 0.25 + v.level * 2.2 * k)) : 0.25));
  return (
    <span
      className={cn('mic-badge', v.on ? 'is-on' : 'is-off', v.speaking && 'is-speaking', className)}
      role="img"
      aria-label={label}
      title={label}
      data-testid="mic-badge"
      data-mic={v.speaking ? 'speaking' : v.on ? 'on' : 'off'}
    >
      {v.on ? (
        <span className="mic-badge-bars" aria-hidden>
          {bars.map((h, i) => (
            <span key={i} style={{ transform: `scaleY(${h})` }} />
          ))}
        </span>
      ) : (
        <IconMicOff size={12} />
      )}
    </span>
  );
}
