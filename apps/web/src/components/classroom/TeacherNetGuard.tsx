'use client';

import { clog } from '@/lib/clientLog';
import { useEffect, useRef, useState } from 'react';
import { useRoomContext } from '@livekit/components-react';
import {
  ConnectionState,
  LocalVideoTrack,
  RemoteTrackPublication,
  Track,
  VideoQuality,
  type Room,
} from 'livekit-client';
import {
  initialNetState,
  netActions,
  netLevelOf,
  netNotice,
  stepNet,
  badReasons,
  settling,
  NET_RECOVERED_NOTICE,
  type DownLevel,
  type NetSample,
  type NetState,
  type UpLevel,
} from '@/lib/netDegrade';
import { startTicker } from '@/lib/teacherPulse';
import { senderKind } from '@/lib/realtimePackets';
import { enqueueLocalPublish } from './localPublish';

const SAMPLE_EVERY_MS = 2_000;
const RECOVERED_SHOW_MS = 6_000;

/** The levels survive a rejoin (a weak network often causes one). */
let carried: { up: UpLevel; down: DownLevel } = { up: 0, down: 0 };

type Counts = { lost: number; received: number };

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Upload side, from the camera's (or else the mic's) sender stats. */
function readUpStats(
  report: RTCStatsReport | undefined,
  seenMeasurements: Map<string, number>
): { bwLimited: boolean; loss: number | null; rttMs: number | null } {
  let bwLimited = false;
  let loss: number | null = null;
  let rtt: number | null = null;
  report?.forEach((s: Record<string, unknown>) => {
    if (s.type === 'outbound-rtp' && s.kind === 'video' && s.qualityLimitationReason === 'bandwidth') bwLimited = true;
    if (s.type === 'remote-inbound-rtp') {
      // Only fresh reports: a layer that stopped sending (level 2 keeps the
      // lowest only) keeps its last loss and RTT forever, which read as a
      // permanently bad network in the Dec 9 throttle test.
      const n = num(s.roundTripTimeMeasurements);
      const key = String(s.id);
      const prev = seenMeasurements.get(key);
      if (n != null) seenMeasurements.set(key, n);
      if (n == null || prev === undefined || n <= prev) return;
      const f = num(s.fractionLost);
      if (f != null) loss = Math.max(loss ?? 0, f);
      const r = num(s.roundTripTime);
      if (r != null) rtt = Math.max(rtt ?? 0, r * 1000);
    }
    if (s.type === 'candidate-pair' && s.state === 'succeeded' && s.nominated) {
      const r = num(s.currentRoundTripTime);
      if (r != null) rtt = Math.max(rtt ?? 0, r * 1000);
    }
  });
  return { bwLimited, loss, rttMs: rtt };
}

/** Student camera publications the teacher currently receives. */
function studentCameraPubs(room: Room): RemoteTrackPublication[] {
  const out: RemoteTrackPublication[] = [];
  room.remoteParticipants.forEach((p) => {
    if (senderKind(p.identity) !== 'student') return;
    const pub = p.getTrackPublication(Track.Source.Camera);
    if (pub && pub.isSubscribed) out.push(pub);
  });
  return out;
}

/** Give a paused student video back to adaptive stream (not "always on"). */
function releaseStudentVideo(pub: RemoteTrackPublication) {
  const p = pub as unknown as { requestedDisabled?: boolean; emitTrackUpdate?: () => void };
  p.requestedDisabled = undefined;
  try {
    p.emitTrackUpdate?.();
  } catch {
    /* unsubscribed meanwhile */
  }
}

/**
 * Teacher only (Part G4). Samples the teacher's link every 2 s, steps media
 * down on a slow network and back up when it recovers (lib/netDegrade), and
 * tells the teacher what it did. Voice, board and screen share are untouched.
 */
export function TeacherNetGuard() {
  const room = useRoomContext();
  const [levels, setLevels] = useState(carried);
  const [recoveredAt, setRecoveredAt] = useState<number | null>(null);
  const stateRef = useRef<NetState>(initialNetState(carried));

  useEffect(() => {
    if (!room) return;
    let alive = true;
    let busy = false;
    const pausedStudentVideos = new Set<RemoteTrackPublication>();
    let pausedCamera: LocalVideoTrack | null = null;
    let lowCamera: LocalVideoTrack | null = null;
    const downPrev = new Map<string, Counts>();
    const upSeen = new Map<string, number>();

    const cameraTrack = (): LocalVideoTrack | null => {
      const t = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
      return t instanceof LocalVideoTrack ? t : null;
    };

    const sample = async (): Promise<NetSample> => {
      const at = Date.now();
      const connected = room.state === ConnectionState.Connected;
      const cam = cameraTrack();
      const camLive = cam && !cam.isMuted && !cam.isUpstreamPaused ? cam : null;
      const mic = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track;
      const up = readUpStats(await (camLive ?? mic)?.getRTCStatsReport().catch(() => undefined), upSeen);
      // Download loss over the last interval, from up to 6 received videos.
      let lost = 0;
      let received = 0;
      let seen = 0;
      for (const p of room.remoteParticipants.values()) {
        for (const pub of p.videoTrackPublications.values()) {
          if (seen >= 6 || !pub.track || !pub.isEnabled) continue;
          seen++;
          const rep = await pub.track.getRTCStatsReport().catch(() => undefined);
          rep?.forEach((s: Record<string, unknown>) => {
            if (s.type !== 'inbound-rtp') return;
            const key = String(s.id);
            const now = { lost: num(s.packetsLost) ?? 0, received: num(s.packetsReceived) ?? 0 };
            const prev = downPrev.get(key);
            downPrev.set(key, now);
            if (!prev) return;
            lost += Math.max(0, now.lost - prev.lost);
            received += Math.max(0, now.received - prev.received);
          });
        }
      }
      const downLoss = lost + received >= 50 ? lost / (lost + received) : null;
      return {
        at,
        connected,
        // LiveKit's own quality rating is not used (Dec 10): it rated the
        // camera's layers, not the link, and stepped teachers down for nothing.
        // A bandwidth-limited camera only counts while it sends all its layers.
        camBandwidthLimited: up.bwLimited && !!camLive && lowCamera !== camLive,
        upLoss: up.loss,
        rttMs: up.rttMs,
        downLoss,
      };
    };

    const apply = async (lv: { up: UpLevel; down: DownLevel }) => {
      const act = netActions(lv);
      // 1. Student videos.
      if (act.studentVideosOff) {
        for (const pub of studentCameraPubs(room)) {
          if (pub.isEnabled || !pausedStudentVideos.has(pub)) {
            pub.setEnabled(false);
            pausedStudentVideos.add(pub);
          }
        }
      } else if (pausedStudentVideos.size) {
        pausedStudentVideos.forEach(releaseStudentVideo);
        pausedStudentVideos.clear();
      }
      // 2 and 3. Teacher camera, through the same queue as every publish step.
      await enqueueLocalPublish(async () => {
        const cam = cameraTrack();
        if (act.cameraLowOnly && cam) {
          // Re-asserted every sample: dynacast may switch layers back on.
          cam.setPublishingQuality(VideoQuality.LOW);
          lowCamera = cam;
        } else if (lowCamera) {
          if (lowCamera === cam) cam.setPublishingQuality(VideoQuality.HIGH);
          lowCamera = null;
        }
        if (act.cameraPaused && cam) {
          if (!cam.isUpstreamPaused) await cam.pauseUpstream().catch(() => undefined);
          pausedCamera = cam;
        } else if (pausedCamera) {
          if (pausedCamera === cam && cam.isUpstreamPaused) await cam.resumeUpstream().catch(() => undefined);
          pausedCamera = null;
        }
      });
    };

    const tick = async () => {
      if (busy || !alive) return;
      busy = true;
      try {
        const s = await sample();
        if (!alive) return;
        const prev = stateRef.current;
        const camBwFor = prev.camBwSince == null || !s.camBandwidthLimited ? 0 : s.at - prev.camBwSince;
        const w = badReasons(s, camBwFor, settling(prev, s.at));
        const next = stepNet(prev, s);
        stateRef.current = next;
        if (next.up !== prev.up || next.down !== prev.down) {
          const lv = { up: next.up, down: next.down };
          carried = lv;
          setLevels(lv);
          const from = netLevelOf(prev);
          const to = netLevelOf(next);
          const why = [...(next.up !== prev.up ? w.up : []), ...(next.down !== prev.down ? w.down : [])].join(' ');
          console.info('teacher network step', prev.up, prev.down, '->', next.up, next.down, why || 'good');
          clog('netlevel', { from, to, up: next.up, down: next.down, why: why.slice(0, 60) || 'good' });
          if (to === 0) setRecoveredAt(Date.now());
        }
        if (s.connected) await apply({ up: next.up, down: next.down });
      } catch (e) {
        console.warn('teacher network guard', e);
      } finally {
        busy = false;
      }
    };

    const stop = startTicker(SAMPLE_EVERY_MS, () => void tick());
    return () => {
      alive = false;
      stop();
      // Leave nothing paused behind if the class view unmounts.
      pausedStudentVideos.forEach(releaseStudentVideo);
      pausedStudentVideos.clear();
    };
  }, [room]);

  useEffect(() => {
    if (recoveredAt == null) return;
    const t = window.setTimeout(() => setRecoveredAt(null), RECOVERED_SHOW_MS);
    return () => window.clearTimeout(t);
  }, [recoveredAt]);

  const level = netLevelOf(levels);
  const text = netNotice(levels) ?? (recoveredAt != null ? NET_RECOVERED_NOTICE : null);
  if (!text) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="teacher-net-notice"
      data-level={level}
      className={`pointer-events-none fixed left-1/2 top-10 z-[79] max-w-[min(92vw,34rem)] -translate-x-1/2 rounded-2xl border px-4 py-2 text-center text-xs font-semibold shadow-lg backdrop-blur ${
        level > 0 ? 'border-amber-300/40 bg-black/80 text-amber-100' : 'border-emerald-300/40 bg-black/80 text-emerald-100'
      }`}
    >
      {text}
    </div>
  );
}
