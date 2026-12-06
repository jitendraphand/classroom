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
import { IconMicLock, IconMicOff } from '@/components/ui/Icons';
import { cn } from '@/lib/cn';

export type MicView = { on: boolean; speaking: boolean; level: number; cam: boolean };

/** Mic on = a published, unmuted microphone. */
export function micViewOf(p: Pick<Participant, 'getTrackPublication' | 'isSpeaking' | 'audioLevel'> | null | undefined): MicView {
  if (!p) return { on: false, speaking: false, level: 0, cam: false };
  const pub = p.getTrackPublication(Track.Source.Microphone);
  const on = !!pub && !pub.isMuted;
  const camPub = p.getTrackPublication(Track.Source.Camera);
  const cam = !!camPub && !camPub.isMuted;
  return { on, speaking: on && p.isSpeaking, level: on ? Math.max(0, Math.min(1, p.audioLevel || 0)) : 0, cam };
}

/**
 * Mic state shown as off for these identities (Dec 6, #115): while staff talk
 * privately with the teacher, students must see no sign the teacher's mic is on
 * or that they are speaking. Module-level so every tile and badge follows it.
 */
const hiddenMics = new Set<string>();
const hiddenListeners = new Set<() => void>();

export function isMicHidden(identity: string | null | undefined): boolean {
  return !!identity && hiddenMics.has(identity);
}

/** While `on`, `identity`'s mic reads as off everywhere on this page. */
export function useHideMic(identity: string | null | undefined, on: boolean) {
  useEffect(() => {
    if (!identity || !on) return;
    hiddenMics.add(identity);
    hiddenListeners.forEach((f) => f());
    return () => {
      hiddenMics.delete(identity);
      hiddenListeners.forEach((f) => f());
    };
  }, [identity, on]);
}

function useMicHidden(identity: string | null | undefined): boolean {
  const [hidden, setHidden] = useState(() => isMicHidden(identity));
  useEffect(() => {
    const read = () => setHidden(isMicHidden(identity));
    read();
    hiddenListeners.add(read);
    return () => {
      hiddenListeners.delete(read);
    };
  }, [identity]);
  return hidden;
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
      setView({ on: false, speaking: false, level: 0, cam: false });
      return;
    }
    let timer: number | null = null;
    const read = () =>
      setView((cur) => {
        const next = micViewOf(p);
        const level = Math.round(next.level * 10) / 10;
        return cur.on === next.on && cur.speaking === next.speaking && cur.level === level && cur.cam === next.cam ? cur : { ...next, level };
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
  const hidden = useMicHidden(identity);
  return hidden ? { on: false, speaking: false, level: 0, cam: view.cam } : view;
}

/**
 * Corner badge for a video tile. `identity` null hides it.
 * With `onClick` it is a button (Dec 6, #111: mute / unmute / unlock from the
 * tile); `label` then says what a tap does, `tone` 'locked' shows a lock.
 */
export function MicBadge({
  identity,
  className,
  onClick,
  label: actionLabel,
  disabled,
  tone,
}: {
  identity: string | null | undefined;
  className?: string;
  onClick?: () => void;
  label?: string;
  disabled?: boolean;
  tone?: 'locked' | 'allowed' | 'live';
}) {
  const v = useMicView(identity);
  if (!identity) return null;
  const state = !v.on ? 'Mic off' : v.speaking ? 'Speaking' : 'Mic on';
  const label = actionLabel ? `${tone === 'locked' ? 'Mic locked' : state} · ${actionLabel}` : state;
  // Three bars that grow with the voice level while speaking.
  const bars = [0.55, 1, 0.7].map((k) => (v.speaking ? Math.max(0.25, Math.min(1, 0.25 + v.level * 2.2 * k)) : 0.25));
  const cls = cn('mic-badge', v.on ? 'is-on' : 'is-off', v.speaking && 'is-speaking', tone === 'locked' && 'is-locked', onClick && 'is-action', className);
  const inner = v.on ? (
    <span className="mic-badge-bars" aria-hidden>
      {bars.map((h, i) => (
        <span key={i} style={{ transform: `scaleY(${h})` }} />
      ))}
    </span>
  ) : tone === 'locked' ? (
    <IconMicLock size={12} />
  ) : (
    <IconMicOff size={12} />
  );
  const data = { 'data-testid': 'mic-badge', 'data-mic': v.speaking ? 'speaking' : v.on ? 'on' : 'off', 'data-tone': tone };
  if (onClick) {
    return (
      <button
        type="button"
        className={cls}
        aria-label={label}
        title={label}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        {...data}
      >
        {inner}
      </button>
    );
  }
  return (
    <span className={cls} role="img" aria-label={label} title={label} {...data}>
      {inner}
    </span>
  );
}
