'use client';

/**
 * Admin / sub-admin mic in the live observe view (Dec 6, #115).
 *
 * - "Speak to class": everyone in the class hears you.
 * - "Talk privately with teacher": only the teacher hears you, and the
 *   teacher's mic reaches only you (the teacher's page handles their side).
 * - One talk at a time per class; others see "In use by …". No takeover.
 * - Ends on Stop, on leaving the page, or after 10 minutes without speech.
 *
 * The voice goes out on its own, visible LiveKit connection (a hidden
 * participant's tracks reach nobody). The hidden observer connection stays
 * the way you hear the class.
 */
import { ParticipantEvent, Room, RoomEvent, Track, type ParticipantTrackPermission } from 'livekit-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { IconMic, IconMicOff } from '@/components/ui/Icons';
import { api } from '@/lib/clientFetch';
import { TALK_HEARTBEAT_MS, type TalkMode } from '@/lib/staffTalkLogic';

type TalkInfo = { mine: boolean; adminName: string; mode: TalkMode; since: number } | null;

function teacherIdsOf(room: Room): string[] {
  return [...room.remoteParticipants.keys()].filter((id) => id.startsWith('teacher_') && !id.endsWith('__screen'));
}

/** Private: only the teacher may receive the voice. Class: everyone. */
function applyVoicePermissions(room: Room, mode: TalkMode) {
  if (mode === 'class') {
    room.localParticipant.setTrackSubscriptionPermissions(true, []);
    return;
  }
  const perms: ParticipantTrackPermission[] = teacherIdsOf(room).map((id) => ({ participantIdentity: id, allowAll: true }));
  room.localParticipant.setTrackSubscriptionPermissions(false, perms);
}

/** Admin mic reconnect attempts after LiveKit gave up resuming. */
const RECONNECT_WAITS_MS = [1_000, 3_000, 6_000];

function endTalkBeacon(code: string) {
  void fetch(`/api/admin/live/${encodeURIComponent(code)}/talk`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'end' }),
    keepalive: true,
    credentials: 'same-origin',
  }).catch(() => undefined);
}

export function StaffTalkControls({
  code,
  observerIdentity,
  active,
  onNeedAudio,
  onVoiceIdentity,
}: {
  code: string;
  /** The hidden observer connection's identity (null until connected). */
  observerIdentity: string | null;
  /** Media connected and the page visible. */
  active: boolean;
  /** Turn class audio on (private talk is two-way). */
  onNeedAudio: () => void;
  /** Own voice identity, so the observer never plays your own voice back. */
  onVoiceIdentity: (identity: string | null) => void;
}) {
  const [talk, setTalk] = useState<TalkInfo>(null);
  const [canSpeak, setCanSpeak] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const voiceRef = useRef<Room | null>(null);
  const modeRef = useRef<TalkMode | null>(null);
  const spokeRef = useRef(false);
  const voiceCbRef = useRef(onVoiceIdentity);
  voiceCbRef.current = onVoiceIdentity;
  const mine = !!talk?.mine;

  const url = `/api/admin/live/${encodeURIComponent(code)}/talk`;

  const load = useCallback(async () => {
    const { ok, data } = await api<{ talk: TalkInfo; canSpeak: boolean }>(url);
    if (!ok) return;
    setCanSpeak(!!data.canSpeak);
    // Our own talk is driven by our actions; only someone else's state comes from here.
    setTalk((cur) => (cur?.mine && voiceRef.current ? cur : data.talk));
  }, [url]);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 5_000);
    return () => window.clearInterval(t);
  }, [load]);

  const closeVoice = useCallback(() => {
    const r = voiceRef.current;
    voiceRef.current = null;
    modeRef.current = null;
    voiceCbRef.current(null);
    if (r) void r.disconnect().catch(() => undefined);
  }, []);

  const stop = useCallback(
    async (note = '') => {
      const had = !!voiceRef.current;
      closeVoice();
      setTalk((cur) => (cur?.mine ? null : cur));
      if (note) setMsg(note);
      if (had) await api(url, { body: { action: 'end' } }).catch(() => undefined);
      void load();
    },
    [closeVoice, load, url]
  );

  const reconnectingRef = useRef(false);
  const reconnectRef = useRef<(mode: TalkMode) => Promise<void>>(async () => undefined);
  reconnectRef.current = async (mode: TalkMode) => {
    if (reconnectingRef.current) return;
    reconnectingRef.current = true;
    // Drop the dead connection without ending the talk on the server.
    const dead = voiceRef.current;
    voiceRef.current = null;
    if (dead) void dead.disconnect().catch(() => undefined);
    setMsg('Your mic connection dropped. Reconnecting…');
    try {
      for (const wait of RECONNECT_WAITS_MS) {
        await new Promise((r) => window.setTimeout(r, wait));
        if (!modeRef.current) return; // stopped meanwhile
        setBusy(false);
        await startRef.current(mode, { reconnect: true });
        if (voiceRef.current) {
          setMsg('');
          return;
        }
      }
      voiceRef.current = dead; // so stop() ends the talk on the server
      await stop('Your mic was disconnected. Press Speak again to continue.');
    } finally {
      reconnectingRef.current = false;
    }
  };

  const startRef = useRef<(mode: TalkMode, opts?: { reconnect?: boolean }) => Promise<void>>(async () => undefined);
  const start = async (mode: TalkMode, opts: { reconnect?: boolean } = {}) => {
    if ((busy && !opts.reconnect) || !observerIdentity) return;
    setBusy(true);
    setMsg('');
    try {
      const existing = voiceRef.current;
      // Narrow the audience before telling anyone (class → private).
      if (existing && mode === 'private') applyVoicePermissions(existing, 'private');
      const { ok, status, data } = await api<{ token: string; identity: string; serverUrl: string; talk: TalkInfo; error?: string }>(url, {
        body: { action: 'start', mode, observerIdentity },
      });
      if (!ok) {
        if (existing && modeRef.current) applyVoicePermissions(existing, modeRef.current);
        setMsg(data.error || (status === 409 ? 'Someone else is speaking in this class.' : 'Could not start talking.'));
        if (data.talk !== undefined) setTalk(data.talk);
        return;
      }
      if (mode === 'private') onNeedAudio();
      if (existing && existing.localParticipant.identity === data.identity) {
        applyVoicePermissions(existing, mode);
        modeRef.current = mode;
        setTalk(data.talk);
        return;
      }
      if (existing) closeVoice();
      const room = new Room({
        adaptiveStream: false,
        dynacast: false,
        disconnectOnPageLeave: true,
        audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      voiceRef.current = room;
      modeRef.current = mode;
      room.on(RoomEvent.Disconnected, () => {
        // Dec 8: LiveKit gave up resuming (network drop). Reconnect with a new
        // token, same talk and mode, before giving up; the server keeps the
        // talk for a few seconds (lib/staffTalk VOICE_DROP_GRACE_MS).
        if (voiceRef.current === room) void reconnectRef.current(mode);
      });
      // A teacher who (re)joins must still hear a private talk.
      room.on(RoomEvent.ParticipantConnected, () => {
        if (modeRef.current) applyVoicePermissions(room, modeRef.current);
      });
      room.localParticipant.on(ParticipantEvent.IsSpeakingChanged, (s: boolean) => {
        if (s) spokeRef.current = true;
      });
      await room.connect(data.serverUrl, data.token, { autoSubscribe: false });
      if (voiceRef.current !== room) {
        void room.disconnect();
        return;
      }
      voiceCbRef.current(data.identity);
      // Permissions first, then the mic: a private voice never reaches students.
      applyVoicePermissions(room, mode);
      await room.localParticipant.setMicrophoneEnabled(true);
      spokeRef.current = true;
      setTalk(data.talk);
    } catch {
      if (opts.reconnect) {
        // The retry loop decides; leave nothing half-open.
        const r = voiceRef.current;
        voiceRef.current = null;
        if (r) void r.disconnect().catch(() => undefined);
      } else {
        await stop('Could not turn on your mic. Check the browser permission.');
      }
    } finally {
      setBusy(false);
    }
  };
  startRef.current = start;

  // Heartbeat: keeps the lock; the server ends it after 10 minutes without speech.
  useEffect(() => {
    if (!mine) return;
    const t = window.setInterval(async () => {
      const r = voiceRef.current;
      const pub = r?.localParticipant.getTrackPublication(Track.Source.Microphone);
      const spoke = spokeRef.current || !!r?.localParticipant.isSpeaking;
      spokeRef.current = false;
      const { ok, data } = await api<{ active: boolean; reason?: string }>(url, { body: { action: 'beat', spoke: spoke && !pub?.isMuted } });
      if (ok && !data.active) {
        await stop(data.reason === 'idle' ? 'Your mic turned off after 10 minutes without speaking.' : 'Your talk has ended.');
      }
    }, TALK_HEARTBEAT_MS);
    return () => window.clearInterval(t);
  }, [mine, stop, url]);

  // Leaving the page (or the observer connection going away) ends the talk.
  useEffect(() => {
    const onHide = () => {
      if (!voiceRef.current) return;
      closeVoice();
      endTalkBeacon(code);
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      onHide();
    };
  }, [code, closeVoice]);

  useEffect(() => {
    if (!active && voiceRef.current) void stop();
  }, [active, stop]);

  if (!canSpeak) return null;
  const other = talk && !talk.mine ? talk : null;
  const disabled = busy || !active || !observerIdentity;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="staff-talk" data-state={mine ? `mine-${talk?.mode}` : other ? 'other' : 'free'}>
      {other ? (
        <span className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-1.5 text-sm text-amber-200" data-testid="staff-talk-in-use">
          Mic in use by {other.adminName} ({other.mode === 'private' ? 'with the teacher' : 'to the class'})
        </span>
      ) : mine ? (
        <>
          <span className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/50 bg-rose-500/20 px-3 py-1.5 text-sm font-medium text-rose-100" data-testid="staff-talk-live">
            <IconMic size={15} />
            {talk?.mode === 'private' ? 'Talking privately with the teacher' : 'Speaking to the class'}
          </span>
          <button
            type="button"
            className="btn-secondary px-3 py-1.5 text-sm"
            disabled={disabled}
            data-testid="staff-talk-switch"
            onClick={() => void start(talk?.mode === 'private' ? 'class' : 'private')}
          >
            {talk?.mode === 'private' ? 'Switch to whole class' : 'Switch to teacher only'}
          </button>
          <button type="button" className="btn-danger px-3 py-1.5 text-sm" disabled={busy} data-testid="staff-talk-stop" onClick={() => void stop()}>
            <IconMicOff size={15} className="mr-1 inline" />
            Stop talking
          </button>
        </>
      ) : (
        <>
          <button type="button" className="btn-secondary px-3 py-1.5 text-sm" disabled={disabled} data-testid="staff-talk-class" onClick={() => void start('class')}>
            <IconMic size={15} className="mr-1 inline" />
            Speak to class
          </button>
          <button type="button" className="btn-secondary px-3 py-1.5 text-sm" disabled={disabled} data-testid="staff-talk-private" onClick={() => void start('private')}>
            Talk privately with teacher
          </button>
        </>
      )}
      {msg && (
        <span className="text-xs text-slate-400" role="status" data-testid="staff-talk-msg">
          {msg}
        </span>
      )}
    </div>
  );
}
