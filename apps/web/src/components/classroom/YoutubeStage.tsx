'use client';

/**
 * YouTube "watch together" (Dec 6). See lib/youtubeLogic.ts.
 *
 * Teacher: a normal YouTube player (its own controls). Play, pause, seek and
 * speed are reported to the server, which tells the class at once.
 * Students: a player without controls that follows the teacher. It plays
 * with sound when the browser allows; otherwise it plays muted with a
 * "Tap for sound" button (phones and iPads need a tap).
 */
import { useRoomContext } from '@livekit/components-react';
import { RoomEvent } from 'livekit-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { IconFilm, IconSpeaker, IconSpeakerOff } from '@/components/ui/Icons';
import { senderKind } from '@/lib/realtimePackets';
import {
  YT_EMBED_HOST,
  YT_TOPIC,
  decodeYtPacket,
  expectedPos,
  needsSeek,
  parseYoutubeUrl,
  TEACHER_BUFFER_PAUSE_MS,
  ytErrorText,
  type YtView,
} from '@/lib/youtubeLogic';

/* ---------- The IFrame API, loaded once ---------- */

type YtPlayer = {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(s: number, allowSeekAhead: boolean): void;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  setVolume(v: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getPlaybackRate(): number;
  setPlaybackRate(r: number): void;
  loadVideoById(o: { videoId: string; startSeconds?: number }): void;
  cueVideoById(o: { videoId: string; startSeconds?: number }): void;
  getVideoData?(): { title?: string };
  destroy(): void;
};
type YtNamespace = { Player: new (el: HTMLElement, opts: Record<string, unknown>) => YtPlayer };
type YtWindow = Window & { YT?: YtNamespace; onYouTubeIframeAPIReady?: () => void };

const S_UNSTARTED = -1;
const S_ENDED = 0;
const S_PLAYING = 1;
const S_PAUSED = 2;
const S_BUFFERING = 3;
const S_CUED = 5;

let apiPromise: Promise<YtNamespace> | null = null;
function loadYtApi(): Promise<YtNamespace> {
  const w = window as YtWindow;
  if (w.YT?.Player) return Promise.resolve(w.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise<YtNamespace>((resolve, reject) => {
    const prev = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      prev?.();
      if (w.YT?.Player) resolve(w.YT);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => {
      apiPromise = null;
      reject(new Error('YouTube could not be reached'));
    };
    document.head.appendChild(s);
  });
  return apiPromise;
}

/* ---------- The class's video: /state plus live packets ---------- */

export type YtHeld = { view: YtView; at: number } | null;

/**
 * Latest video state for this device. Packets (server-sent) are instant;
 * /state covers late joiners and missed packets. A /state answer that only
 * repeats what we already follow is ignored, so the player is not nudged.
 */
export function useYoutubeView(fromState: YtView | null | undefined): YtHeld {
  const room = useRoomContext();
  const [held, setHeld] = useState<YtHeld>(null);
  const take = useCallback((v: YtView | null) => {
    setHeld((cur) => {
      if (!v) return null;
      const now = Date.now();
      if (cur && cur.view.n === v.n && cur.view.id === v.id && cur.view.playing === v.playing && cur.view.rate === v.rate) {
        if (Math.abs(expectedPos(cur.view, now - cur.at) - v.pos) < 0.75) return cur;
      }
      return { view: v, at: now };
    });
  }, []);
  // /state: undefined = not loaded yet (keep what we have).
  useEffect(() => {
    if (fromState !== undefined) take(fromState);
  }, [fromState, take]);
  useEffect(() => {
    const onData = (payload: Uint8Array, participant?: { identity?: string }, _k?: unknown, topic?: string) => {
      if (topic !== YT_TOPIC || senderKind(participant?.identity) !== 'server') return;
      try {
        const pkt = decodeYtPacket(JSON.parse(new TextDecoder().decode(payload)));
        if (pkt) take(pkt.v);
      } catch {
        /* ignore */
      }
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room, take]);
  return held;
}

/* ---------- Teacher: paste a link ---------- */

export function YoutubeStartDialog({ onStart, onClose }: { onStart: (url: string) => Promise<string | null>; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!parseYoutubeUrl(url)) {
      setError('Paste a YouTube video link (youtube.com/watch?v=…, youtu.be/…, or a Shorts link).');
      return;
    }
    setBusy(true);
    const err = await onStart(url);
    setBusy(false);
    if (err) setError(err);
    else onClose();
  };
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 px-4" role="presentation" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="yt-start-title"
        data-testid="yt-start-dialog"
        className="w-full max-w-md rounded-2xl border border-white/10 bg-ink-900 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="yt-start-title" className="flex items-center gap-2 font-display text-lg font-semibold text-white">
          <IconFilm size={18} /> Show a YouTube video
        </h3>
        <p className="mt-1 text-xs text-slate-400">
          Every student watches it on their own device, in step with you: when you play, pause or jump, so do they. It uses each
          student&apos;s own internet data. Some videos cannot be shown inside other sites; YouTube may show ads.
        </p>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <input
            className="input min-w-0 flex-1"
            value={url}
            autoFocus
            inputMode="url"
            maxLength={500}
            placeholder="https://youtu.be/…"
            aria-label="YouTube link"
            onChange={(e) => {
              setUrl(e.target.value);
              setError('');
            }}
          />
          <button type="submit" className="btn-primary px-4" disabled={busy || !url.trim()} data-testid="yt-start">
            Show
          </button>
        </form>
        {error && (
          <p className="mt-2 text-sm text-danger-fg" role="alert">
            {error}
          </p>
        )}
        <div className="mt-3 flex justify-end">
          <button type="button" className="btn-ghost px-3 py-1.5 text-sm" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- The player ---------- */

type Sync = { n: number; playing: boolean; pos: number; rate: number };

export function YoutubeStage({
  held,
  isTeacher,
  onSync,
  onStop,
  compact = false,
  onToggleCompact,
  askBeforeLoading = false,
}: {
  held: NonNullable<YtHeld>;
  isTeacher: boolean;
  /** Teacher: report the player (play / pause / seek / speed). */
  onSync?: (s: Sync) => void;
  onStop?: () => void;
  /** Teacher: a smaller box in the corner, so the class videos show. */
  compact?: boolean;
  onToggleCompact?: () => void;
  /** Student on Audio data saver: load only after they choose to watch. */
  askBeforeLoading?: boolean;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YtPlayer | null>(null);
  const readyRef = useRef(false);
  const heldRef = useRef(held);
  heldRef.current = held;
  const syncRef = useRef(onSync);
  syncRef.current = onSync;
  const loadedN = useRef<number | null>(null);
  const [error, setError] = useState('');
  const [muted, setMuted] = useState(isTeacher);
  const [needsTap, setNeedsTap] = useState(false);
  const [title, setTitle] = useState('');
  const [optIn, setOptIn] = useState(!askBeforeLoading);
  /** Teacher: what we last told the server, to spot seeks. */
  const lastSent = useRef<{ s: Sync; at: number } | null>(null);
  const startedAt = useRef(0);
  /** Teacher: the player is buffering (Dec 14): the class is paused there after TEACHER_BUFFER_PAUSE_MS. */
  const bufferTimer = useRef<number | null>(null);
  const n = held.view.n;
  const videoId = held.view.id;

  const send = useCallback((playing: boolean, pos: number, rate: number) => {
    const s = { n: heldRef.current.view.n, playing, pos, rate };
    lastSent.current = { s, at: Date.now() };
    syncRef.current?.(s);
  }, []);

  // Create the player once (per mount); later videos load into it.
  useEffect(() => {
    if (!optIn) return;
    let gone = false;
    const el = document.createElement('div');
    boxRef.current?.appendChild(el);
    const h = heldRef.current;
    const start = Math.floor(expectedPos(h.view, Date.now() - h.at));
    loadYtApi()
      .then((YT) => {
        if (gone) return;
        startedAt.current = Date.now();
        loadedN.current = h.view.n;
        playerRef.current = new YT.Player(el, {
          host: YT_EMBED_HOST,
          videoId: h.view.id,
          width: '100%',
          height: '100%',
          playerVars: {
            // Dec 14: a video just started waits for the teacher's player (`cue`).
            autoplay: h.view.playing || (isTeacher && h.view.cue) ? 1 : 0,
            start,
            controls: isTeacher ? 1 : 0,
            disablekb: isTeacher ? 0 : 1,
            fs: 0,
            rel: 0,
            playsinline: 1,
            iv_load_policy: 3,
            modestbranding: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              readyRef.current = true;
              const p = playerRef.current!;
              // Teacher starts muted: their mic would send the video to the class a second time.
              if (isTeacher) p.mute();
              else p.unMute();
              tick();
            },
            onStateChange: (e: { data: number }) => {
              const p = playerRef.current;
              if (!p) return;
              if (e.data === S_PLAYING) {
                // Playing muted after the browser refused sound: keep "Tap for sound".
                if (!p.isMuted()) setNeedsTap(false);
                const t = p.getVideoData?.().title;
                if (t) setTitle(t);
              }
              if (!isTeacher) return;
              if (bufferTimer.current !== null && e.data !== S_BUFFERING) {
                window.clearTimeout(bufferTimer.current);
                bufferTimer.current = null;
              }
              if (e.data === S_BUFFERING && lastSent.current?.s.playing && bufferTimer.current === null) {
                // Dec 14: the teacher's player stalls; students kept playing and ran
                // ahead. After a second, pause the class at the teacher's point;
                // PLAYING resumes everyone from there.
                bufferTimer.current = window.setTimeout(() => {
                  bufferTimer.current = null;
                  const q = playerRef.current;
                  if (q && q.getPlayerState() === S_BUFFERING) send(false, q.getCurrentTime(), q.getPlaybackRate());
                }, TEACHER_BUFFER_PAUSE_MS);
              }
              if (e.data === S_PLAYING) send(true, p.getCurrentTime(), p.getPlaybackRate());
              else if (e.data === S_PAUSED) send(false, p.getCurrentTime(), p.getPlaybackRate());
              else if (e.data === S_ENDED) send(false, p.getDuration() || p.getCurrentTime(), p.getPlaybackRate());
            },
            onPlaybackRateChange: () => {
              const p = playerRef.current;
              if (isTeacher && p) send(p.getPlayerState() === S_PLAYING, p.getCurrentTime(), p.getPlaybackRate());
            },
            onError: (e: { data: number }) => setError(ytErrorText(e.data, isTeacher)),
          },
        });
      })
      .catch(() => setError('YouTube could not be reached on this network.'));
    return () => {
      gone = true;
      readyRef.current = false;
      if (bufferTimer.current !== null) window.clearTimeout(bufferTimer.current);
      bufferTimer.current = null;
      try {
        playerRef.current?.destroy();
      } catch {
        /* already gone */
      }
      playerRef.current = null;
      el.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optIn, isTeacher]);

  /** Bring the player in line with the class (students), or report seeks (teacher). */
  const tick = useCallback(() => {
    const p = playerRef.current;
    if (!p || !readyRef.current) return;
    const h = heldRef.current;
    const since = Date.now() - h.at;
    // A new video (or the same one restarted).
    if (loadedN.current !== h.view.n) {
      loadedN.current = h.view.n;
      startedAt.current = Date.now();
      setError('');
      // Students load a paused (just started) video without playing it (Dec 14).
      if (!isTeacher && !h.view.playing) p.cueVideoById({ videoId: h.view.id, startSeconds: expectedPos(h.view, since) });
      else p.loadVideoById({ videoId: h.view.id, startSeconds: expectedPos(h.view, since) });
      return;
    }
    const state = p.getPlayerState();
    const cur = p.getCurrentTime();
    // Player status on the box, for field checks and tests.
    stageRef.current?.setAttribute('data-state', String(state));
    stageRef.current?.setAttribute('data-pos', cur.toFixed(1));
    if (isTeacher) {
      // A jump in the player (seek bar) that YouTube reported without a pause.
      const last = lastSent.current;
      if (state === S_PLAYING && last) {
        const want = expectedPos({ id: '', ...last.s }, Date.now() - last.at);
        if (Math.abs(cur - want) > 1.5 || Date.now() - last.at > 15_000) send(true, cur, p.getPlaybackRate());
      }
      // Moved while paused (no state change is reported for that).
      if (state === S_PAUSED && last && !last.s.playing && Math.abs(cur - last.s.pos) > 0.5) send(false, cur, p.getPlaybackRate());
      setMuted(p.isMuted());
      return;
    }
    if (p.getPlaybackRate() !== h.view.rate) p.setPlaybackRate(h.view.rate);
    // The video finished on this device: do not start it again.
    const dur = p.getDuration();
    if (state === S_ENDED && dur > 0 && expectedPos(h.view, since) >= dur - 1) return;
    if (h.view.playing) {
      if (state !== S_PLAYING && state !== S_BUFFERING) p.playVideo();
      if (state !== S_BUFFERING && needsSeek(h.view, cur, since)) p.seekTo(expectedPos(h.view, since), true);
      // The browser refused to play with sound: play muted, ask for a tap.
      if ((state === S_UNSTARTED || state === S_CUED) && Date.now() - startedAt.current > 2500 && !p.isMuted()) {
        p.mute();
        p.playVideo();
        setNeedsTap(true);
      }
    } else {
      if (state === S_PLAYING || state === S_BUFFERING) p.pauseVideo();
      // (Seeking a video that never started would start it.)
      if (state !== S_UNSTARTED && state !== S_CUED && needsSeek(h.view, cur, since)) p.seekTo(h.view.pos, true);
    }
    setMuted(p.isMuted());
  }, [isTeacher, send]);

  useEffect(() => {
    const t = window.setInterval(tick, 1000);
    return () => window.clearInterval(t);
  }, [tick]);
  // Act on every change at once, not at the next second.
  useEffect(() => {
    tick();
  }, [held, tick]);

  const toggleSound = () => {
    const p = playerRef.current;
    if (!p) return;
    if (p.isMuted()) {
      p.unMute();
      p.setVolume(100);
      if (heldRef.current.view.playing) p.playVideo();
      setMuted(false);
      setNeedsTap(false);
    } else {
      p.mute();
      setMuted(true);
    }
  };

  return (
    <div
      ref={stageRef}
      // Teacher: above the class-video panel (z 34), below chat / roster windows (46+).
      className={`${isTeacher ? 'z-[40]' : 'z-[25]'} ${
        compact
          ? 'absolute bottom-3 right-3 flex aspect-video w-[min(420px,55%)] flex-col overflow-hidden rounded-xl border border-white/15 bg-black shadow-2xl'
          : 'absolute inset-0 flex flex-col bg-black'
      }`}
      data-testid="yt-stage"
      data-video={videoId}
      data-n={n}
    >
      <div className={`flex shrink-0 items-center gap-2 bg-ink-950/95 px-2 py-1.5 text-xs text-slate-200 ${isTeacher ? '' : 'max-sm:mt-12'}`}>
        <IconFilm size={15} className="shrink-0 text-red-400" />
        <span className="min-w-0 flex-1 truncate" data-testid="yt-title">
          {title || (isTeacher ? 'YouTube video' : 'Video from your teacher')}
        </span>
        {optIn && (
          <button
            type="button"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/10 px-2 py-1 hover:bg-white/20"
            onClick={toggleSound}
            data-testid="yt-sound"
            aria-pressed={!muted}
            title={isTeacher ? 'Your own sound only. Students hear the video from their own device.' : undefined}
          >
            {muted ? <IconSpeakerOff size={14} /> : <IconSpeaker size={14} />}
            {isTeacher ? (muted ? 'My sound off' : 'My sound on') : muted ? 'Sound off' : 'Sound on'}
          </button>
        )}
        {isTeacher && onToggleCompact && (
          <button type="button" className="shrink-0 rounded-lg bg-white/10 px-2 py-1 hover:bg-white/20" onClick={onToggleCompact} data-testid="yt-compact">
            {compact ? 'Bigger' : 'Smaller'}
          </button>
        )}
        {isTeacher && onStop && (
          <button type="button" className="shrink-0 rounded-lg bg-red-500/80 px-2 py-1 font-semibold text-white hover:bg-red-500" onClick={onStop} data-testid="yt-stop">
            Stop video
          </button>
        )}
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={boxRef} className="absolute inset-0 [&>div]:h-full [&>div]:w-full [&_iframe]:h-full [&_iframe]:w-full" />
        {/* Students cannot click into the player (the teacher drives it). */}
        {!isTeacher && <div className="absolute inset-0" aria-hidden />}
        {isTeacher && muted && !error && !compact && (
          <p className="pointer-events-none absolute left-2 top-2 max-w-xs rounded-lg bg-black/70 px-2 py-1 text-2xs text-slate-200" data-testid="yt-teacher-note">
            Your sound is off so your mic does not send the video twice. Students hear it on their own device.
          </p>
        )}
        {!optIn && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ink-950 px-6 text-center text-sm text-slate-300">
            <p>Your teacher is showing a YouTube video. Watching it uses your internet data.</p>
            <button type="button" className="btn-primary px-4 py-2" onClick={() => setOptIn(true)} data-testid="yt-watch">
              Watch the video
            </button>
          </div>
        )}
        {needsTap && !error && (
          <button
            type="button"
            className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-white px-5 py-3 text-base font-semibold text-ink-950 shadow-lg"
            onClick={toggleSound}
            data-testid="yt-tap-sound"
          >
            <IconSpeaker size={16} /> Tap for sound
          </button>
        )}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center bg-ink-950/90 px-6 text-center text-sm text-slate-200" role="alert" data-testid="yt-error">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
