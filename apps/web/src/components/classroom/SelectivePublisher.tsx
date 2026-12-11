'use client';
import { clog, errorName } from '@/lib/clientLog';

/**
 * Publishes this participant's camera (only while allowed: teacher, or a
 * student in the visible sample with the panel shown) and microphone,
 * following the SFU grant. (Split out of ClassroomRoom.tsx.)
 */
import { parkCamera, takeParkedCamera } from '@/lib/cameraPark';
import { useLocalParticipant, useRoomContext } from '@livekit/components-react';
import {
  Track,
  LocalVideoTrack,
  LocalAudioTrack,
  RoomEvent,
  VideoPreset,
  type Participant,
} from 'livekit-client';
import { useEffect, useRef, useState } from 'react';
import { createVoiceTrack, onVoiceSettings, voiceDelayMs, voiceKey as currentVoiceKey } from '@/lib/audio/voiceProcessor';
import { keepMicWarmOnMute } from '@/lib/micWarm';
import { audioSessionForMic } from '@/lib/audio/audioSession';
import { micSendOff, watchMicSend } from '@/lib/audio/micHealth';
import { micAudioPreset } from '@/lib/audio/audioQuality';
import { cameraConstraints, choiceKey, getCameraChoice } from '@/lib/cameraChoice';
import { useCameraChoice } from './CameraPicker';
import { isMobileOs } from '@/lib/audio/voiceSettings';
import { delayedVideoTrack } from '@/lib/videoDelay';

/**
 * Camera and microphone are published in ONE named stream (Nov 29). Without a
 * name the SFU gave each track its own stream id (msid "PA_…|TR_…"), so the
 * receiving browser treated them as unrelated and never lip-synced them: on a
 * real network the audio and video jitter buffers drifted apart. With a shared
 * stream they form one sync group and the browser keeps them aligned (adding
 * a little delay to whichever is early).
 */
export const AV_STREAM = 'av';
import { cameraProfile, studentCamera, teacherCamera } from '@/lib/videoQuality';
import { withNegotiationRetry } from '@/lib/joinPacingLogic';
import { enqueueLocalPublish, micLeaking, micStillPublished, releaseMutedMic, releasedMics, resumeMic, safeStop, silenceMutedMic, unpublishThenStop } from './localPublish';
import { waitForVisibleNow } from '@/lib/mediaVisibility';
import { micPublishAllowed, ownMicCurrent } from '@/lib/audioPolicy';
import {
  buildMediaIssue,
  queryMediaPermission,
  withPermissionPrompt,
  type MediaAccessIssue,
} from '@/lib/permissions';

/** Human-readable camera failure. Shown instead of publishing a fake camera. */
export function cameraErrorMessage(err: unknown): string {
  const name =
    err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera access was blocked. Allow the camera for this site in your browser settings, then turn the camera on again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No camera was found on this device.';
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return 'The camera is in use by another app or could not be started. Close other apps using it, then turn the camera on again.';
  }
  if (typeof navigator !== 'undefined' && !navigator.mediaDevices?.getUserMedia) {
    return 'This browser cannot open a camera here. Use an https address and a current browser.';
  }
  return 'Could not start the camera.';
}

/**
 * Local camera + mic publishing.
 *
 * The camera is opened ONCE (getUserMedia) for the self-preview. When this
 * client is allowed to publish video, a clone of that same MediaStreamTrack is
 * published: cloning does not open the device a second time, so mobile
 * browsers and drivers that only allow one capture keep working, and stopping
 * the published clone never freezes the preview. If the camera cannot be
 * opened, nothing is published and `onCameraError` / `onCameraIssue` explain why.
 */
export function SelectivePublisher({
  isTeacher,
  presenterQuality = false,
  canPublishVideo,
  camWanted = true,
  mutedByTeacher,
  camDesired,
  camDeviceNeeded = true,
  micDesired,
  localCamStream,
  setLocalCamStream,
  onCameraError,
  onCameraIssue,
  onMicIssue,
  camRetryTick = 0,
  micRetryTick = 0,
}: {
  /** Teacher: 720p simulcast camera; student: small single-layer camera. */
  isTeacher: boolean;
  /**
   * Staff meeting co-presenter (Dec 11 Part 6): the presenter's camera
   * quality on a student seat. Takes effect when the camera is (re)opened.
   */
  presenterQuality?: boolean;
  canPublishVideo: boolean;
  /** Students: send camera video only while the teacher shows it (lib/camOnDemand). */
  camWanted?: boolean;
  mutedByTeacher: boolean;
  camDesired: boolean;
  /**
   * Student camera standby (lib/cameraStandby): false while nothing needs the
   * camera. The device is then closed but the camera stays "on" (camDesired);
   * it reopens as soon as this turns true. Teachers always pass true.
   */
  camDeviceNeeded?: boolean;
  micDesired: boolean;
  localCamStream: MediaStream | null;
  setLocalCamStream: (s: MediaStream | null) => void;
  onCameraError?: (message: string | null) => void;
  onCameraIssue?: (issue: MediaAccessIssue | null) => void;
  onMicIssue?: (issue: MediaAccessIssue | null) => void;
  camRetryTick?: number;
  micRetryTick?: number;
}) {
  const { localParticipant } = useLocalParticipant();
  const room = useRoomContext();
  const camTrackRef = useRef<LocalVideoTrack | null>(null);
  /** The preview MediaStreamTrack the published clone was made from. */
  const camSourceRef = useRef<MediaStreamTrack | null>(null);
  const micTrackRef = useRef<LocalAudioTrack | null>(null);
  const videoGen = useRef(0);
  const [camRecoveryTick, setCamRecoveryTick] = useState(0);
  // A student can learn it entered the sample (server push) a moment before the
  // SFU grants the camera; retry the publish when our permissions change.
  const [permTick, setPermTick] = useState(0);

  const camDesiredRef = useRef(camDesired);
  camDesiredRef.current = camDesired;
  const camNeededRef = useRef(camDeviceNeeded);
  camNeededRef.current = camDeviceNeeded;
  const micDesiredRef = useRef(micDesired);
  micDesiredRef.current = micDesired;
  // When the user asked to unmute (for the unmute → first packet measure).
  const unmuteAtRef = useRef(0);
  const prevDesiredRef = useRef(false);
  if (micDesired && !prevDesiredRef.current && typeof performance !== 'undefined') unmuteAtRef.current = performance.now();
  prevDesiredRef.current = micDesired;
  const mutedRef = useRef(mutedByTeacher);
  mutedRef.current = mutedByTeacher;
  const localCamRef = useRef(localCamStream);
  localCamRef.current = localCamStream;
  // Remember whether the camera reported a problem (blocked, missing): the
  // self-check below does not keep retrying a camera the browser refuses.
  const camIssueOpenRef = useRef(false);
  /** The camera step is running (device opening, permission prompt): no self-check kick. */
  const camOpeningRef = useRef(false);
  const camGenRef = useRef(0);
  const onCameraIssueRef = useRef((issue: MediaAccessIssue | null) => {
    camIssueOpenRef.current = !!issue;
    onCameraIssue?.(issue);
  });
  onCameraIssueRef.current = (issue: MediaAccessIssue | null) => {
    camIssueOpenRef.current = !!issue;
    onCameraIssue?.(issue);
  };
  const onMicIssueRef = useRef(onMicIssue);
  onMicIssueRef.current = onMicIssue;
  const onCameraErrorRef = useRef(onCameraError);
  onCameraErrorRef.current = onCameraError;

  // Explicit Retry button for microphone.
  useEffect(() => {
    if (micRetryTick > 0) setPermTick((n) => n + 1);
  }, [micRetryTick]);

  // Watch browser permission changes (late grant in site settings → publish without rejoin).
  useEffect(() => {
    let cancelled = false;
    let camStatus: PermissionStatus | null = null;
    let micStatus: PermissionStatus | null = null;
    const onCamChange = () => {
      if (cancelled || !camStatus) return;
      if (camStatus.state === 'granted' && camDesiredRef.current) {
        onCameraErrorRef.current?.(null);
        onCameraIssueRef.current?.(null);
        setCamRecoveryTick((n) => n + 1);
      } else if (camStatus.state === 'denied' && camDesiredRef.current) {
        onCameraIssueRef.current?.(buildMediaIssue({ media: 'camera', permState: 'denied' }));
      }
    };
    const onMicChange = () => {
      if (cancelled || !micStatus) return;
      if (micStatus.state === 'granted' && micDesiredRef.current && !mutedRef.current) {
        onMicIssueRef.current?.(null);
        setPermTick((n) => n + 1);
      } else if (micStatus.state === 'denied' && micDesiredRef.current && !mutedRef.current) {
        onMicIssueRef.current?.(
          buildMediaIssue({ media: 'microphone', permState: 'denied', unmutedPrompt: !isTeacher })
        );
      }
    };
    void queryMediaPermission('camera').then(({ status }) => {
      if (cancelled || !status) return;
      camStatus = status;
      status.addEventListener?.('change', onCamChange);
    });
    void queryMediaPermission('microphone').then(({ status }) => {
      if (cancelled || !status) return;
      micStatus = status;
      status.addEventListener?.('change', onMicChange);
    });
    return () => {
      cancelled = true;
      camStatus?.removeEventListener?.('change', onCamChange);
      micStatus?.removeEventListener?.('change', onMicChange);
    };
  }, [isTeacher]);

  // Chosen camera (front / back / named webcam), Dec 1.
  const camChoiceKey = choiceKey(useCameraChoice());
  const openedChoiceRef = useRef('');

  // Set before the camera effect's cleanup runs on unmount (effects clean up
  // in order), so that cleanup can park the camera for a rejoin.
  const unmountingRef = useRef(false);
  useEffect(() => {
    unmountingRef.current = false;
    return () => {
      unmountingRef.current = true;
    };
  }, []);

  // Camera capture (separate from microphone so denying one never blocks the other).
  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let recoverTimer: number | null = null;

    async function setupLocal() {
      if (!camDesired || !camDeviceNeeded) {
        // Off, or on but in standby: release the device (camera light off).
        localCamRef.current?.getTracks().forEach((t) => t.stop());
        setLocalCamStream(null);
        onCameraErrorRef.current?.(null);
        onCameraIssueRef.current?.(null);
        return;
      }

      // If we already have a live video track (e.g. a late permission event fired), keep it,
      // unless a different camera was chosen (Dec 1: front / back / named webcam).
      const existingLive = localCamRef.current?.getVideoTracks().some((t) => t.readyState === 'live');
      if (existingLive && openedChoiceRef.current !== camChoiceKey) {
        localCamRef.current?.getTracks().forEach((t) => t.stop());
        setLocalCamStream(null);
      } else if (existingLive) {
        onCameraErrorRef.current?.(null);
        onCameraIssueRef.current?.(null);
        return;
      }

      // Rejoin: take back the camera the previous mount parked (lib/cameraPark).
      stream = takeParkedCamera(camChoiceKey);
      if (stream) openedChoiceRef.current = camChoiceKey;

      if (!stream) {
        // iPhone / iPad Safari rejects getUserMedia in the background: wait until visible.
        // Computers open it at once (share toolbar while the class tab is hidden, #113).
        if (waitForVisibleNow()) return;

        const secure = typeof window === 'undefined' ? true : window.isSecureContext !== false;
        const hasDevices = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
        const pre = await queryMediaPermission('camera');
        if (cancelled) return;
        if (!secure || !hasDevices) {
          setLocalCamStream(null);
          onCameraErrorRef.current?.(cameraErrorMessage(null));
          onCameraIssueRef.current?.(
            buildMediaIssue({ media: 'camera', permState: pre.state, secureContext: secure, hasMediaDevices: hasDevices })
          );
          return;
        }
        if (pre.state === 'denied') {
          setLocalCamStream(null);
          onCameraErrorRef.current?.(cameraErrorMessage({ name: 'NotAllowedError' }));
          onCameraIssueRef.current?.(buildMediaIssue({ media: 'camera', permState: 'denied' }));
          return;
        }

        try {
          const base = cameraProfile(isTeacher || presenterQuality).capture as MediaTrackConstraints;
          const choice = getCameraChoice();
          try {
            stream = await withPermissionPrompt(() =>
              navigator.mediaDevices.getUserMedia({ video: cameraConstraints(base, choice), audio: false })
            );
          } catch (e) {
            // The chosen camera is gone (unplugged): fall back to the default one.
            if (!choice || (e as { name?: string })?.name !== 'OverconstrainedError') throw e;
            stream = await withPermissionPrompt(() => navigator.mediaDevices.getUserMedia({ video: base, audio: false }));
          }
          openedChoiceRef.current = camChoiceKey;
        } catch (deviceErr) {
          console.warn('camera unavailable', deviceErr);
        clog('media', { phase: 'fail', dev: 'cam', step: 'open', err: errorName(deviceErr) });
          if (!cancelled) {
            setLocalCamStream(null);
            const post = await queryMediaPermission('camera');
            onCameraErrorRef.current?.(cameraErrorMessage(deviceErr));
            onCameraIssueRef.current?.(
              buildMediaIssue({
                media: 'camera',
                err: deviceErr,
                permState: post.state === 'unknown' ? pre.state : post.state,
                secureContext: secure,
                hasMediaDevices: hasDevices,
              })
            );
          }
          return;
        }
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      onCameraErrorRef.current?.(null);
      onCameraIssueRef.current?.(null);
      setLocalCamStream(stream);

      // iOS Safari / device switch: if the OS ends the video track on backgrounding
      // or device unplug, re-acquire cleanly once the tab is visible again.
      const vTrack = stream.getVideoTracks()[0];
      if (vTrack) {
        vTrack.addEventListener(
          'ended',
          () => {
            if (cancelled || !camDesiredRef.current || !camNeededRef.current) return;
            if (waitForVisibleNow()) return;
            if (recoverTimer) window.clearTimeout(recoverTimer);
            recoverTimer = window.setTimeout(() => {
              if (!cancelled && camDesiredRef.current && camNeededRef.current) setCamRecoveryTick((n) => n + 1);
            }, 300);
          },
          { once: true }
        );
      }
    }

    const gen = ++camGenRef.current;
    camOpeningRef.current = true;
    void setupLocal().finally(() => {
      if (camGenRef.current === gen) camOpeningRef.current = false;
    });
    return () => {
      cancelled = true;
      if (recoverTimer) window.clearTimeout(recoverTimer);
      // Unmounting with the camera still wanted (a rejoin): park it briefly
      // for the next mount instead of closing the device.
      if (stream && unmountingRef.current && camDesiredRef.current && camNeededRef.current) {
        parkCamera(stream, openedChoiceRef.current);
      } else {
        stream?.getTracks().forEach((t) => t.stop());
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camDesired, camDeviceNeeded, camRetryTick, camRecoveryTick, camChoiceKey]);

  // Recover ended camera or mic tracks after backgrounding (iOS Safari) or hardware switch.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    let visTimer: number | null = null;
    const checkRecovery = () => {
      if (document.visibilityState === 'hidden') return;
      if (visTimer) window.clearTimeout(visTimer);
      visTimer = window.setTimeout(() => {
        visTimer = null;
        if (document.visibilityState === 'hidden') return;
        if (camDesiredRef.current && camNeededRef.current) {
          const live = localCamRef.current?.getVideoTracks().some((t) => t.readyState === 'live');
          if (!live) setCamRecoveryTick((n) => n + 1);
        }
        if (micDesiredRef.current && !mutedRef.current && localParticipant) {
          const pub = localParticipant.getTrackPublication(Track.Source.Microphone)?.track;
          if (!ownMicCurrent(micTrackRef.current, pub)) {
            setPermTick((n) => n + 1);
          }
        }
      }, 300);
    };
    document.addEventListener('visibilitychange', checkRecovery);
    window.addEventListener('pageshow', checkRecovery);
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    md?.addEventListener?.('devicechange', checkRecovery);
    return () => {
      if (visTimer) window.clearTimeout(visTimer);
      document.removeEventListener('visibilitychange', checkRecovery);
      window.removeEventListener('pageshow', checkRecovery);
      md?.removeEventListener?.('devicechange', checkRecovery);
    };
  }, [localParticipant]);

  const previewTrack =
    localCamStream?.getVideoTracks().find((t) => t.readyState === 'live') ?? null;

  useEffect(() => {
    if (!room || isTeacher) return;
    const on = (_prev: unknown, p: Participant) => {
      if (p === room.localParticipant) setPermTick((n) => n + 1);
    };
    room.on(RoomEvent.ParticipantPermissionsChanged, on);
    return () => {
      room.off(RoomEvent.ParticipantPermissionsChanged, on);
    };
  }, [room, isTeacher]);

  // Dec 9 (Part G): a student's camera publication is KEPT across page turns,
  // sample changes and camera standby. It is paused (nothing sent) or its
  // picture swapped in place (replaceTrack), never unpublished and published
  // again. Each new publication adds lines to every subscriber's session
  // description, and on Dec 8 that churn grew the teacher's resume message past
  // LiveKit's 2 MiB limit, so resumes failed and the teacher dropped. Only
  // turning the camera off (or the SFU dropping it) ends the publication.
  const canSendRef = useRef(canPublishVideo);
  canSendRef.current = canPublishVideo;
  useEffect(() => {
    if (!localParticipant || !room) return;
    void permTick;
    const gen = ++videoGen.current;
    const participant = localParticipant;
    const live = previewTrack && previewTrack.readyState === 'live' ? previewTrack : null;

    void enqueueLocalPublish(async () => {
      if (gen !== videoGen.current) return;

      let current = camTrackRef.current;
      // The SFU dropped our publication (reconnect, revoked grant): start over.
      if (current && participant.getTrackPublication(Track.Source.Camera)?.track !== current) {
        camTrackRef.current = null;
        camSourceRef.current = null;
        safeStop(current);
        current = null;
      }

      if (!camDesired) {
        if (current) {
          camTrackRef.current = null;
          camSourceRef.current = null;
          await unpublishThenStop(participant, current);
        }
        return;
      }

      const wrap = (src: MediaStreamTrack) => {
        const clone = src.clone();
        // Desktops: hold the camera back as long as noise removal holds the
        // microphone back, so they reach students in step (lib/videoDelay).
        const delayed = isMobileOs(navigator.userAgent || '', navigator.maxTouchPoints || 0) ? null : delayedVideoTrack(clone, voiceDelayMs);
        return delayed ?? clone;
      };

      if (current) {
        if (!live) {
          // Camera standby (device closed): keep the publication, muted.
          if (camSourceRef.current) {
            camSourceRef.current = null;
            try {
              current.mediaStreamTrack.stop();
            } catch {
              /* already stopped */
            }
            await current.mute().catch(() => undefined);
          }
          return;
        }
        if (camSourceRef.current !== live) {
          const old = current.mediaStreamTrack;
          try {
            await current.replaceTrack(wrap(live), true);
          } catch (e) {
            console.warn('camera swap', e);
            camTrackRef.current = null;
            camSourceRef.current = null;
            await unpublishThenStop(participant, current);
            if (gen === videoGen.current) setPermTick((n) => n + 1);
            return;
          }
          try {
            old.stop();
          } catch {
            /* already stopped */
          }
          camSourceRef.current = live;
        }
        if (gen !== videoGen.current) return;
        await applyCamSend(current, isTeacher || canSendRef.current);
        return;
      }

      // First publication: only once the camera is live and allowed now.
      if (!live || !canPublishVideo) return;
      const track = new LocalVideoTrack(wrap(live), undefined, true);
      try {
        // Retry a negotiation timeout (join waves) instead of giving up the camera.
        const studentCam = studentCamera() as { simulcast: boolean; encoding: { maxBitrate: number; maxFramerate: number }; layers?: readonly { width: number; height: number; maxBitrate: number; maxFramerate: number }[] };
        const camOpts =
          isTeacher || presenterQuality
            ? {
                source: Track.Source.Camera,
                stream: AV_STREAM,
                simulcast: teacherCamera().simulcast,
                videoEncoding: teacherCamera().encoding,
                videoSimulcastLayers: teacherCamera().layers.map(
                  (l) => new VideoPreset(l.width, l.height, l.maxBitrate, l.maxFramerate)
                ),
              }
            : {
                source: Track.Source.Camera,
                stream: AV_STREAM,
                simulcast: studentCam.simulcast,
                videoEncoding: studentCam.encoding,
                // Staff meetings: a small layer for the gallery's small tiles.
                ...(studentCam.layers?.length
                  ? { videoSimulcastLayers: studentCam.layers.map((l) => new VideoPreset(l.width, l.height, l.maxBitrate, l.maxFramerate)) }
                  : {}),
              };
        await withNegotiationRetry(() => participant.publishTrack(track, camOpts), {
          beforeRetry: async () => {
            await participant.unpublishTrack(track, false).catch(() => undefined);
          },
          shouldContinue: () => gen === videoGen.current,
        });
      } catch (e) {
        console.warn('publish video', e);
        clog('media', { phase: 'fail', dev: 'cam', step: 'publish', err: errorName(e) });
        await unpublishThenStop(participant, track);
        return;
      }
      if (gen !== videoGen.current) {
        await unpublishThenStop(participant, track);
        return;
      }
      camTrackRef.current = track;
      camSourceRef.current = live;
      await applyCamSend(track, isTeacher || canSendRef.current);
    });
    // applyCamSend reads refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canPublishVideo, camDesired, previewTrack, localParticipant, room, isTeacher, presenterQuality, permTick]);

  // Cameras on demand: pause / resume the published track (no renegotiation).
  // Students send only while wanted AND on the teacher's page (or spotlighted).
  const camWantedRef = useRef(camWanted);
  camWantedRef.current = camWanted;
  const applyCamSend = async (track: LocalVideoTrack, allowed: boolean) => {
    try {
      // A server mute (camera left the page) is undone once it is back.
      if (allowed && track.isMuted && track.mediaStreamTrack.readyState === 'live') await track.unmute();
      if (isTeacher) return;
      const send = allowed && camWantedRef.current;
      if (send && track.isUpstreamPaused) await track.resumeUpstream();
      else if (!send && !track.isUpstreamPaused) await track.pauseUpstream();
    } catch (e) {
      console.warn('camera on demand', e);
        clog('media', { phase: 'fail', dev: 'cam', step: 'open', err: errorName(e) });
    }
  };
  useEffect(() => {
    if (isTeacher || !localParticipant) return;
    void enqueueLocalPublish(async () => {
      const track = camTrackRef.current;
      if (!track || !camSourceRef.current) return;
      await applyCamSend(track, canSendRef.current);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camWanted, canPublishVideo, isTeacher, localParticipant]);

  // Unmount: stop the published clone (the preview stream is stopped by its owner).
  useEffect(() => {
    return () => {
      const track = camTrackRef.current;
      camTrackRef.current = null;
      camSourceRef.current = null;
      safeStop(track);
    };
  }, []);

  // Dec 6 (#113): self-check. The real mic and camera follow the buttons in
  // every mode (class home, whiteboard, share toolbar), even if a step was
  // missed while the class tab was hidden:
  // - mic off: nothing may leave (muted and the sender carries no track);
  // - mic on but still muted / paused: run the mic step again;
  // - camera on but no live camera: open it again (not while the browser
  //   reports a problem, which the camera notice explains).
  useEffect(() => {
    if (!localParticipant) return;
    let lastCamKick = 0;
    const iv = window.setInterval(() => {
      const mic = micTrackRef.current;
      const wantMic = micDesiredRef.current && !mutedRef.current;
      if (mic && !wantMic && micLeaking(mic)) {
        void enqueueLocalPublish(async () => {
          if (micTrackRef.current === mic && !(micDesiredRef.current && !mutedRef.current)) await silenceMutedMic(mic);
        });
      } else if (mic && wantMic && (mic.isMuted || mic.isUpstreamPaused)) {
        setPermTick((n) => n + 1);
      }
      if (camDesiredRef.current && camNeededRef.current && !camIssueOpenRef.current && !camOpeningRef.current && !waitForVisibleNow()) {
        const live = localCamRef.current?.getVideoTracks().some((t) => t.readyState === 'live');
        const now = Date.now();
        if (!live && now - lastCamKick > 5000) {
          lastCamKick = now;
          setCamRecoveryTick((n) => n + 1);
        }
      }
    }, 1500);
    return () => window.clearInterval(iv);
  }, [localParticipant]);

  // Noise-removal settings: a change republishes the mic with the new chain.
  const [voiceKey, setVoiceKey] = useState(() => currentVoiceKey(isTeacher));
  useEffect(() => onVoiceSettings(() => setVoiceKey(currentVoiceKey(isTeacher))), [isTeacher]);
  const micKeyRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const participant = localParticipant;
    if (!participant) return;
    void permTick; // students: retry when the SFU grant arrives (unmute race) or mic recovers
    void enqueueLocalPublish(async () => {
      if (cancelled) return;
      // Teacher mute is authoritative — never publish audio while mutedByTeacher
      const want = micDesired && !mutedByTeacher;
      // Our track is no longer the live published mic (SFU unpublished it on a
      // grant change, or the device ended it): drop it, publish fresh below.
      const pubMic = participant.getTrackPublication(Track.Source.Microphone)?.track;
      if (micTrackRef.current && !ownMicCurrent(micTrackRef.current, pubMic) && !micStillPublished(micTrackRef.current, pubMic)) {
        const stale = micTrackRef.current;
        micTrackRef.current = null;
        await unpublishThenStop(participant, stale);
        if (cancelled) return;
      }
      if (want && micTrackRef.current && micKeyRef.current !== voiceKey) {
        const old = micTrackRef.current;
        micTrackRef.current = null;
        await unpublishThenStop(participant, old);
        if (cancelled) return;
      }
      if (!want) {
        onMicIssueRef.current?.(null);
        micSendOff();
        // Self-mute keeps the published mic, muted (nothing is sent):
        // - computers keep the device open, so the next unmute is instant
        //   (lib/micWarm);
        // - phones and tablets release the device (no call audio mode) but
        //   keep the publication, so unmuting adds no new track (Part G).
        // A teacher mute takes the grant away; that track goes as before.
        const warm = micTrackRef.current;
        if (warm && !mutedByTeacher) {
          const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
          const maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;
          if (keepMicWarmOnMute({ mutedByTeacher, ua, maxTouchPoints })) {
            await silenceMutedMic(warm);
          } else if (!releasedMics.has(warm)) {
            await releaseMutedMic(warm);
            // Mic closed: iPhone/iPad back to loudspeaker media playback.
            audioSessionForMic(false);
          }
          if (warm.isMuted) return;
        }
        const track = micTrackRef.current;
        micTrackRef.current = null;
        if (track) {
          await unpublishThenStop(participant, track);
          // Mic closed: iPhone/iPad back to loudspeaker media playback.
          audioSessionForMic(false);
        }
        if (cancelled) return;
        // Muted = nothing published and the mic device released. A muted
        // publication (LiveKit mute) would keep the mic device open:
        // on phones that keeps the call audio mode (quiet earpiece playback).
        const stray = participant.getTrackPublication(Track.Source.Microphone)?.track as LocalAudioTrack | undefined;
        if (stray) await unpublishThenStop(participant, stray);
        return;
      }
      // Not granted yet (teacher just unmuted us): wait for the grant
      // (ParticipantPermissionsChanged re-runs this) instead of a 403.
      if (!micTrackRef.current && !micPublishAllowed(participant.permissions)) return;

      if (!micTrackRef.current) {
        // Wait until visible before opening the mic on iPhone / iPad only (#113).
        if (waitForVisibleNow()) return;
        const secure = typeof window === 'undefined' ? true : window.isSecureContext !== false;
        const hasDevices = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
        const pre = await queryMediaPermission('microphone');
        if (cancelled || mutedByTeacher) return;
        if (!secure || !hasDevices) {
          onMicIssueRef.current?.(
            buildMediaIssue({ media: 'microphone', permState: pre.state, secureContext: secure, hasMediaDevices: hasDevices })
          );
          return;
        }
        if (pre.state === 'denied') {
          onMicIssueRef.current?.(
            buildMediaIssue({ media: 'microphone', permState: 'denied', unmutedPrompt: !isTeacher })
          );
          return;
        }

        try {
          // Cleaned up (noise removal, teacher voice focus) where the device
          // can; otherwise the browser-processed mic. Never fails for that.
          // iPhone/iPad: a call session while the mic is open.
          audioSessionForMic(true);
          const track = await withPermissionPrompt(() => createVoiceTrack(isTeacher));
          if (cancelled || mutedByTeacher) {
            safeStop(track);
            return;
          }
          try {
            // Retry a negotiation timeout (join waves) before giving up the mic.
            await withNegotiationRetry(
              () =>
                participant.publishTrack(track, {
                  source: Track.Source.Microphone,
                  stream: AV_STREAM,
                  // Teacher 48 kbps Opus, students speech quality; both high
                  // priority so audio wins over video when the link is tight.
                  audioPreset: micAudioPreset(isTeacher),
                  dtx: true,
                  // RED re-sends every Opus frame (~2x audio bitrate). Worth it for
                  // the one teacher voice; students hear each other, so N student
                  // mics with RED cost every listener 2N streams of audio.
                  red: isTeacher,
                }),
              {
                beforeRetry: async () => {
                  await participant.unpublishTrack(track, false).catch(() => undefined);
                },
                shouldContinue: () => !cancelled && !mutedByTeacher,
              }
            );
          } catch (e) {
            safeStop(track);
            throw e;
          }
          if (cancelled || mutedByTeacher) {
            await unpublishThenStop(participant, track);
            return;
          }
          micTrackRef.current = track;
          micKeyRef.current = voiceKey;
          onMicIssueRef.current?.(null);
          track.mediaStreamTrack?.addEventListener(
            'ended',
            () => {
              if (!cancelled && micDesiredRef.current && !mutedRef.current && !waitForVisibleNow()) {
                setPermTick((n) => n + 1);
              }
            },
            { once: true }
          );
        } catch (e) {
          console.warn('mic', e);
        clog('media', { phase: 'fail', dev: 'mic', step: 'publish', err: errorName(e) });
          if (!cancelled) {
            const post = await queryMediaPermission('microphone');
            onMicIssueRef.current?.(
              buildMediaIssue({
                media: 'microphone',
                err: e,
                permState: post.state === 'unknown' ? pre.state : post.state,
                secureContext: secure,
                hasMediaDevices: hasDevices,
                unmutedPrompt: !isTeacher,
              })
            );
          }
          return;
        }
      }
      if (cancelled) return;
      try {
        // Our own track only (never LiveKit's enable-microphone helper: with no
        // publication it would open a second, untracked mic). A server-side
        // mute (teacher muted, then allowed again) is undone here.
        const mine = micTrackRef.current;
        if (mine && releasedMics.has(mine)) {
          // Re-opening a released mic: iPhone/iPad only while visible (#113).
          if (waitForVisibleNow()) return;
          audioSessionForMic(true);
        }
        if (mine) await resumeMic(mine);
        // "Connecting…" on the mic until packets really leave.
        if (mine && !cancelled) watchMicSend(mine, unmuteAtRef.current || performance.now());
      } catch (e) {
        console.warn('mic unmute', e);
        clog('media', { phase: 'fail', dev: 'mic', step: 'unmute', err: errorName(e) });
        // A released mic that cannot re-open in place: publish a fresh one.
        const mine = micTrackRef.current;
        if (mine && releasedMics.has(mine) && !cancelled) {
          micTrackRef.current = null;
          releasedMics.delete(mine);
          await unpublishThenStop(participant, mine);
          if (!cancelled) setPermTick((n) => n + 1);
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [micDesired, mutedByTeacher, localParticipant, isTeacher, voiceKey, permTick]);

  return null;
}

export function CameraErrorBanner({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <div
      role="alert"
      className="fixed left-1/2 top-3 z-[70] flex max-w-[min(92vw,34rem)] -translate-x-1/2 items-start gap-3 rounded-xl border border-danger-fg/30 bg-surface-1/95 px-4 py-3 text-sm text-slate-100 shadow-lift backdrop-blur"
    >
      <span className="flex-1">
        <span className="font-semibold text-danger-fg">Camera unavailable. </span>
        {message}
      </span>
      <button
        type="button"
        className="shrink-0 text-xs font-semibold text-slate-300 hover:underline"
        onClick={onDismiss}
      >
        Dismiss
      </button>
    </div>
  );
}
