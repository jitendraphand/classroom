'use client';

/**
 * Teacher side of a school admin talking in the class (Dec 6, #115).
 *
 * - Banner + chime when an admin starts talking (no decline: the school may
 *   always speak in its classes).
 * - Private talk: this teacher's microphone goes to the admin only. Before
 *   the mic is switched on, the teacher's own track permissions let every
 *   other participant (and the other hidden observers) receive every track
 *   except the microphone; afterwards the mic goes back to how it was and the
 *   permissions are lifted again.
 */
import { useRoomContext } from '@livekit/components-react';
import { ConnectionState, RoomEvent, Track } from 'livekit-client';
import { useEffect, useRef, useState } from 'react';
import { useHideMic } from './MicBadge';
import { keptMicAfterPrivate, PRIVATE_UNMUTE_DELAY_MS, teacherPrivatePermissions, type TeacherTalkView } from '@/lib/staffTalkLogic';

/** Two soft notes (no file to load). */
export function playTalkChime() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const t0 = ctx.currentTime;
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const s = t0 + i * 0.18;
      g.gain.setValueAtTime(0, s);
      g.gain.linearRampToValueAtTime(0.18, s + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.35);
      o.connect(g).connect(ctx.destination);
      o.start(s);
      o.stop(s + 0.4);
    });
    window.setTimeout(() => void ctx.close().catch(() => undefined), 1200);
  } catch {
    /* no audio output */
  }
}

/** Admin voice connection gone this long → the talk is treated as over here. */
export const VOICE_GONE_MS = 12_000;

export function staffTalkBannerText(t: Pick<TeacherTalkView, 'mode' | 'adminName'>): string {
  return t.mode === 'private'
    ? `${t.adminName} (school) is talking privately with you. Only you hear them, and your microphone goes only to them; students hear neither.`
    : `${t.adminName} (school) is speaking to the class.`;
}

export function StaffTalkTeacher({
  talk,
  staffObservers,
  micOn,
  setMicOn,
}: {
  talk: TeacherTalkView | null | undefined;
  staffObservers?: string[];
  micOn: boolean;
  setMicOn: (on: boolean) => void;
}) {
  const room = useRoomContext();
  // Dec 8: the admin's voice connection has been gone for VOICE_GONE_MS (their
  // browser crashed, slept or lost the network). Stop treating the talk as
  // private here at once instead of waiting for the server / the next poll,
  // so students hear the teacher again.
  const [goneVoice, setGoneVoice] = useState<string | null>(null);
  const live = talk && talk.voiceIdentity !== goneVoice ? talk : null;
  const talkKey = live ? `${live.voiceIdentity}|${live.mode}` : '';
  const privateTalk = live?.mode === 'private' ? live : null;
  const privateKey = privateTalk ? `${privateTalk.voiceIdentity}|${privateTalk.observerIdentity}` : '';
  const observersKey = (staffObservers ?? []).slice().sort().join(',');
  const micOnRef = useRef(micOn);
  micOnRef.current = micOn;
  const setMicRef = useRef(setMicOn);
  setMicRef.current = setMicOn;
  const observersRef = useRef<string[]>([]);
  observersRef.current = observersKey ? observersKey.split(',') : [];
  const applyRef = useRef<(() => void) | null>(null);

  // Watch the admin's voice connection while a talk is on.
  const voiceId = talk?.voiceIdentity ?? '';
  useEffect(() => {
    if (!room || !voiceId) return;
    let timer = 0;
    const check = () => {
      const here = room.remoteParticipants.has(voiceId);
      if (here) {
        window.clearTimeout(timer);
        timer = 0;
        setGoneVoice((g) => (g === voiceId ? null : g));
      } else if (!timer) {
        timer = window.setTimeout(() => setGoneVoice(voiceId), VOICE_GONE_MS);
      }
    };
    // Give a just-started talk time to connect before counting it as gone.
    const first = window.setTimeout(check, VOICE_GONE_MS);
    room.on(RoomEvent.ParticipantConnected, check);
    room.on(RoomEvent.ParticipantDisconnected, check);
    return () => {
      window.clearTimeout(first);
      window.clearTimeout(timer);
      room.off(RoomEvent.ParticipantConnected, check);
      room.off(RoomEvent.ParticipantDisconnected, check);
    };
  }, [room, voiceId]);

  // Chime once per talk (and when it switches to / from private).
  useEffect(() => {
    if (talkKey) playTalkChime();
  }, [talkKey]);

  // Private talk: restrict the mic to the admin, then switch it on; restore after.
  useEffect(() => {
    if (!room || !privateKey) return;
    const [voiceIdentity, observerIdentity] = privateKey.split('|') as [string, string];
    const micBefore = micOnRef.current;
    let lastKey = '';
    const apply = () => {
      if (room.state !== ConnectionState.Connected) return;
      const me = room.localParticipant;
      const others = [...Array.from(room.remoteParticipants.keys()), ...observersRef.current];
      const perms = teacherPrivatePermissions({
        talk: { voiceIdentity, observerIdentity },
        others,
        micSid: me.getTrackPublication(Track.Source.Microphone)?.trackSid,
        allSids: Array.from(me.trackPublications.values()).map((p) => p.trackSid),
      });
      const key = JSON.stringify(perms);
      if (key === lastKey) return;
      lastKey = key;
      try {
        me.setTrackSubscriptionPermissions(false, perms);
      } catch (e) {
        lastKey = '';
        console.warn('private talk permissions', e);
      }
    };
    applyRef.current = apply;
    apply();
    const events = [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.LocalTrackPublished, RoomEvent.Reconnected, RoomEvent.Connected] as const;
    for (const ev of events) room.on(ev, apply);
    const unmute = window.setTimeout(() => setMicRef.current(true), PRIVATE_UNMUTE_DELAY_MS);
    return () => {
      window.clearTimeout(unmute);
      applyRef.current = null;
      for (const ev of events) room.off(ev, apply);
      // Mic back first, then everyone may receive it again. The class only
      // hears the teacher again if the mic was on before the talk AND is still
      // on (the teacher may have muted during it): ending a private talk never
      // opens the teacher's mic to the class by surprise.
      setMicRef.current(keptMicAfterPrivate(micBefore, micOnRef.current));
      window.setTimeout(() => {
        try {
          room.localParticipant.setTrackSubscriptionPermissions(true, []);
        } catch (e) {
          console.warn('restore permissions', e);
        }
      }, PRIVATE_UNMUTE_DELAY_MS);
    };
  }, [room, privateKey]);

  // Another admin opened / closed the observe view: keep their video going.
  useEffect(() => {
    applyRef.current?.();
  }, [observersKey]);

  if (!live) return null;
  const talkShown = live;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="staff-talk-banner"
      data-mode={talkShown.mode}
      className="pointer-events-none fixed left-1/2 top-3 z-[90] w-[min(92vw,560px)] -translate-x-1/2 rounded-2xl border border-sky-300/40 bg-sky-950/95 px-4 py-2.5 text-sm text-sky-50 shadow-xl"
    >
      <span aria-hidden className="mr-2">📢</span>
      {staffTalkBannerText(talkShown)}
    </div>
  );
}

function HideOneMic({ identity }: { identity: string }) {
  useHideMic(identity, true);
  return null;
}

/**
 * Student side (Dec 6, #115): while an admin talks privately with the teacher,
 * the teacher's mic reads as off on this page (no icon, no level, no speaking
 * outline). The audio itself never reaches students: the teacher's client
 * withholds it.
 */
export function StudentTeacherMicPrivacy({ on }: { on: boolean }) {
  const room = useRoomContext();
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    if (!on) {
      setIds([]);
      return;
    }
    const read = () => {
      const next = [...room.remoteParticipants.keys()].filter((id) => id.startsWith('teacher_') && !id.endsWith('__screen')).sort();
      setIds((cur) => (cur.join('|') === next.join('|') ? cur : next));
    };
    read();
    room.on(RoomEvent.ParticipantConnected, read);
    room.on(RoomEvent.ParticipantDisconnected, read);
    return () => {
      room.off(RoomEvent.ParticipantConnected, read);
      room.off(RoomEvent.ParticipantDisconnected, read);
    };
  }, [room, on]);
  return (
    <>
      {ids.map((id) => (
        <HideOneMic key={id} identity={id} />
      ))}
    </>
  );
}
