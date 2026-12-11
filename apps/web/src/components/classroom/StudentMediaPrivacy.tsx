'use client';

/**
 * Student-side media privacy: a student subscribes only to the teacher,
 * classmates' microphones and the spotlighted camera, and lets only the
 * teacher (plus classmates, for the mic / spotlight camera, and active hidden
 * admin observers) subscribe to their own tracks. (Split out of ClassroomRoom.tsx.)
 */
import { useRoomContext } from '@livekit/components-react';
import { Track, RoomEvent, ConnectionState, VideoQuality, type ParticipantTrackPermission } from 'livekit-client';
import { useEffect, useRef } from 'react';
import { isPresenterParticipant } from './participantRoles';
import { isStaffVoiceIdentity } from '@/lib/staffTalkLogic';

export function buildStudentTrackPermissions(opts: {
  teachers: Iterable<string>;
  classmates: Iterable<string>;
  observers?: Iterable<string>;
  micSid?: string | null;
  camSid?: string | null;
  spotlighted: boolean;
  allowTeacherCam?: boolean;
}): ParticipantTrackPermission[] {
  const teacherList = Array.from(new Set(opts.teachers)).sort();
  const teacherSet = new Set(teacherList);
  const observerList = Array.from(new Set(opts.observers ?? []))
    .filter((id) => !teacherSet.has(id))
    .sort();
  const observerSet = new Set(observerList);
  const classmateList = Array.from(new Set(opts.classmates))
    .filter((id) => !teacherSet.has(id) && !observerSet.has(id))
    .sort();

  const allowTeacherCam = opts.allowTeacherCam !== false;
  const teacherSids = opts.micSid ? [opts.micSid] : [];
  const perms: ParticipantTrackPermission[] = teacherList.map((identity) =>
    allowTeacherCam
      ? { participantIdentity: identity, allowAll: true }
      : { participantIdentity: identity, allowAll: false, allowedTrackSids: teacherSids }
  );

  for (const identity of observerList) {
    perms.push({ participantIdentity: identity, allowAll: true });
  }

  const classmateSids = [
    ...(opts.micSid ? [opts.micSid] : []),
    ...(opts.spotlighted && opts.camSid ? [opts.camSid] : []),
  ];
  if (classmateSids.length) {
    for (const identity of classmateList) {
      perms.push({ participantIdentity: identity, allowAll: false, allowedTrackSids: classmateSids });
    }
  }
  return perms;
}

/**
 * Student-side media privacy (H-4).
 *
 * Subscriber side: the student connects with autoSubscribe off and subscribes
 * only to the teacher's tracks (camera, microphone, screen) and to classmates'
 * microphones (class audio is not limited by the sample). Other students'
 * cameras stay unsubscribed, except the one teacher-spotlighted student.
 *
 * Publisher side (enforced by the SFU for this student's own tracks): only
 * the teacher (and active hidden admin observers) may subscribe to everything;
 * when a student's camera is published solely for an active admin observer,
 * teachers keep microphone access without receiving unwanted camera streams.
 * Classmates may subscribe to the microphone track only, plus this camera
 * while this student is spotlighted.
 */
const NO_SPOTLIGHTS: readonly string[] = [];

export function StudentMediaPrivacy({
  teacherIdentities,
  studentIdentities,
  spotlightIdentities = NO_SPOTLIGHTS,
  observerIdentities = [],
  allowTeacherCam = true,
  spotlightCamWanted = true,
  openToAll = false,
  galleryCamIdentities,
}: {
  teacherIdentities: string[];
  studentIdentities: string[];
  /** LiveKit identities of the spotlighted students (up to 4, Dec 1). */
  spotlightIdentities?: readonly string[];
  /** Active hidden admin observer identities (from /state; never displayed). */
  observerIdentities?: string[];
  /** False when camera is published solely because an admin observer is active. */
  allowTeacherCam?: boolean;
  /**
   * Receive the spotlighted classmate's camera (lib/dataSaver
   * spotlightCameraWanted): false in Share / Audio mode or a long-hidden page.
   */
  spotlightCamWanted?: boolean;
  /**
   * Everyone may receive this seat's tracks: the staff meeting's co-presenter
   * (Dec 11 Part 5, camera and screen share like the presenter's) and every
   * staff meeting joiner (Part 6: everyone sees everyone).
   */
  openToAll?: boolean;
  /**
   * Staff meeting gallery (Dec 11 Part 6): identities whose tiles are on
   * screen; their cameras are received (subject to the data saver, like the
   * spotlight camera).
   */
  galleryCamIdentities?: readonly string[];
}) {
  const room = useRoomContext();
  const teacherKey = teacherIdentities.join(',');
  const studentKey = studentIdentities.join(',');
  const spotKey = [...spotlightIdentities].sort().join(',');
  const observerKey = observerIdentities.join(',');
  const galleryKey = galleryCamIdentities ? [...galleryCamIdentities].sort().join(',') : '';
  const lastPermKey = useRef('');

  useEffect(() => {
    if (!room) return;
    const teacherSet = new Set(teacherKey ? teacherKey.split(',') : []);
    const rosterStudents = studentKey ? studentKey.split(',') : [];
    const observers = observerKey ? observerKey.split(',') : [];

    const spotSet = new Set(spotKey ? spotKey.split(',') : []);
    const gallerySet = new Set(galleryKey ? galleryKey.split(',') : []);
    const sync = () => {
      if (room.state !== ConnectionState.Connected) return;
      const teachers = new Set<string>(teacherSet);
      const classmates = new Set<string>(rosterStudents);

      // Bandwidth: while the teacher shares, their camera is a corner tile,
      // so take its small simulcast layer only (≈90 kbps instead of ≈300).
      const sharing = Array.from(room.remoteParticipants.values()).some(
        (p) => isPresenterParticipant(p, teacherSet) && !!p.getTrackPublication(Track.Source.ScreenShare)
      );
      for (const p of Array.from(room.remoteParticipants.values())) {
        // A staff meeting's co-presenter is taken like the teacher (Dec 11 Part 5).
        const isTeacherP = isPresenterParticipant(p, teacherSet);
        // A school admin speaking to the class (Dec 6, #115): hear them (their
        // mic is subscribed below) but never let them receive this student.
        const staff = isStaffVoiceIdentity(p.identity);
        if (isTeacherP) teachers.add(p.identity);
        else if (!staff) classmates.add(p.identity);
        if (isTeacherP) {
          const cam = p.getTrackPublication(Track.Source.Camera);
          if (cam) {
            try {
              cam.setVideoQuality(sharing ? VideoQuality.LOW : VideoQuality.HIGH);
            } catch {
              /* not subscribed yet */
            }
          }
        }
        for (const pub of Array.from(p.trackPublications.values())) {
          const spotlightCam =
            spotlightCamWanted && spotSet.has(p.identity) && pub.source === Track.Source.Camera;
          const galleryCam = spotlightCamWanted && gallerySet.has(p.identity) && pub.source === Track.Source.Camera;
          const want = isTeacherP || pub.source === Track.Source.Microphone || spotlightCam || galleryCam;
          if (pub.isSubscribed !== want) {
            try {
              pub.setSubscribed(want);
            } catch (e) {
              console.warn('subscription', e);
            }
          }
        }
      }

      const me = room.localParticipant;
      classmates.delete(me.identity);
      for (const t of Array.from(teachers)) classmates.delete(t);
      const micSid = me.getTrackPublication(Track.Source.Microphone)?.trackSid;
      const camSid = me.getTrackPublication(Track.Source.Camera)?.trackSid;
      const spotlighted = spotSet.has(me.identity);
      if (openToAll) {
        if (lastPermKey.current !== 'all') {
          try {
            me.setTrackSubscriptionPermissions(true);
            lastPermKey.current = 'all';
          } catch (e) {
            lastPermKey.current = '';
            console.warn('track subscription permissions', e);
          }
        }
        return;
      }
      const perms = buildStudentTrackPermissions({
        teachers,
        classmates,
        observers,
        micSid,
        camSid,
        spotlighted,
        allowTeacherCam,
      });
      const key = JSON.stringify(perms);
      if (key === lastPermKey.current) return;
      lastPermKey.current = key;
      try {
        me.setTrackSubscriptionPermissions(false, perms);
      } catch (e) {
        lastPermKey.current = '';
        console.warn('track subscription permissions', e);
      }
    };

    const resync = () => {
      lastPermKey.current = '';
      sync();
    };

    sync();
    room.on(RoomEvent.Connected, resync);
    room.on(RoomEvent.Reconnected, resync);
    room.on(RoomEvent.ParticipantConnected, sync);
    room.on(RoomEvent.ParticipantDisconnected, sync);
    room.on(RoomEvent.TrackPublished, sync);
    room.on(RoomEvent.TrackUnpublished, sync);
    room.on(RoomEvent.TrackSubscribed, sync);
    room.on(RoomEvent.LocalTrackPublished, sync);
    room.on(RoomEvent.LocalTrackUnpublished, sync);
    const iv = window.setInterval(sync, 3000);
    return () => {
      room.off(RoomEvent.Connected, resync);
      room.off(RoomEvent.Reconnected, resync);
      room.off(RoomEvent.ParticipantConnected, sync);
      room.off(RoomEvent.ParticipantDisconnected, sync);
      room.off(RoomEvent.TrackUnpublished, sync);
      room.off(RoomEvent.TrackSubscribed, sync);
      room.off(RoomEvent.TrackPublished, sync);
      room.off(RoomEvent.LocalTrackPublished, sync);
      room.off(RoomEvent.LocalTrackUnpublished, sync);
      window.clearInterval(iv);
    };
  }, [room, teacherKey, studentKey, observerKey, spotKey, allowTeacherCam, spotlightCamWanted, openToAll, galleryKey]);

  return null;
}
