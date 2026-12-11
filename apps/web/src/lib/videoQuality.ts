/**
 * Camera / screen-share capture and encoding settings, in one place.
 * Plain data (no livekit-client import) so it is unit-tested and shared.
 *
 * Teacher camera: 360p15 plus a 180p simulcast layer. Student camera: small
 * single layer, only published while the teacher actually shows it (see
 * camWanted in /state). Screen share: VP9 L2T3_KEY (two spatial layers; frame
 * rate degrades before resolution) with a VP8 720p-floor simulcast backup;
 * slides mode is capped at 15 fps (SLIDES_MAX_FPS), video mode is 720p24. Subscribers
 * use adaptiveStream + dynacast (ClassroomRoom), so the SFU forwards what fits
 * the element and publishers stop encoding layers nobody receives.
 */

export type Layer = { width: number; height: number; maxBitrate: number; maxFramerate: number };

/**
 * Teacher camera: 360p, one layer (2026-10). Students see it in a small
 * floating tile (or not at all when they minimise it or pick "Audio + share
 * only"), and the admin tiles are smaller still, so 720p simulcast cost the
 * teacher's uplink ~1.8 Mbps for pixels nobody displayed. 360p @ 15 fps
 * ≤300 kbps looks the same in that tile (measured ~190 kbps).
 */
/*
 * 2026-12-01 (user: "a little better when only the camera is shown"): the
 * teacher camera is now the class home's main picture, so the top layer is
 * 540p at 24 fps (≤700 kbps). The 360p and 180p layers below it are what
 * phones, small tiles, slow links and data saver receive (adaptiveStream /
 * dynacast pick them), so only students who actually show it large pay for
 * the top layer; with a share on, students still take the 180p layer.
 */
export const TEACHER_CAMERA = {
  capture: { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 24, max: 24 } },
  encoding: { maxBitrate: 700_000, maxFramerate: 24 },
  /**
   * 2026-10-16 (bandwidth): a 180p ~90 kbps lower layer. While a share is on,
   * students subscribe to this small layer only (the camera is a corner tile
   * next to the share); dynacast stops encoding it when nobody wants it.
   */
  simulcast: true,
  layers: [
    { width: 320, height: 180, maxBitrate: 90_000, maxFramerate: 12 },
    { width: 640, height: 360, maxBitrate: 300_000, maxFramerate: 15 },
  ] as Layer[],
} as const;

/**
 * Student camera (2026-11-26): 320×180 at 12 fps, ≤120 kbps, one layer. It is
 * only ever seen as a small tile in the teacher's video panel (or the
 * speaking pop-up / a spotlight), where 12 fps reads the same as 15 and the
 * old 200 kbps cap bought nothing visible. About 40% less student upload and
 * teacher download per tile shown.
 */
export const STUDENT_CAMERA = {
  capture: { width: { ideal: 320 }, height: { ideal: 180 }, frameRate: { ideal: 12, max: 15 } },
  encoding: { maxBitrate: 120_000, maxFramerate: 12 },
  simulcast: false,
} as const;

export const SCREEN_SHARE = {
  // Motion-capable default: ideal 24 fps, max 30. Chrome's screen capturer
  // still skips unchanged frames, so a still slide stays cheap, while a
  // playing video or a moving pointer is no longer stuck at 8 fps.
  // 2026-12-01: up to 1440p, so a high-DPI laptop's tab / window keeps its
  // sharpness (the 720p layer still serves phones, slow links, data saver).
  capture: { width: { ideal: 2560 }, height: { ideal: 1440 }, frameRate: { ideal: 24, max: 30 } },
  /** Top layer: the captured resolution (≤1440p with the capture hints). */
  encoding: { maxBitrate: 3_500_000, maxFramerate: 30 },
  simulcast: true,
  /**
   * VP8/H.264 fallback only (VP9 uses one spatial layer, see SHARE_CODEC):
   * one lower layer at 720p, the floor for legible text on phones (540p blurs
   * small text). Received by small viewports, data-saver students and admin
   * tiles; large viewports keep the top layer.
   */
  layers: [{ width: 1280, height: 720, maxBitrate: 1_200_000, maxFramerate: 24 }] satisfies Layer[],
} as const;

/**
 * Screen-share codec. Chromium publishers send VP9 with ONE spatial layer and
 * three temporal layers (L1T3): the SFU can drop to 1/2 or 1/4 of the frame
 * rate for a slow subscriber but never lowers the resolution (720p+ floor),
 * and VP9 needs ~30-40% fewer bits than VP8 for screen text. Subscribers that
 * cannot decode VP9 (older iOS Safari) get the VP8 backup codec, which the
 * publisher starts on demand (LiveKit backupCodec) with the 720p simulcast
 * layer above. Other publishers (Safari, Firefox) keep VP8 simulcast.
 * Note (2026-10-10): with LiveKit 1.13.9 a subscriber that declines VP9 on
 * purpose did NOT get the backup started (tested with H.264 and VP8 backups,
 * single and dual peer connection): phones therefore still receive the one
 * VP9 1080p layer. lib/subscriberCodecs keeps the decision logic for later.
 */
/*
 * 2026-10-16 (bandwidth): L2T3_KEY = two spatial layers (full + half
 * resolution) x three temporal layers. Phones and small viewports (adaptiveStream
 * with pixelDensity 1) now receive the half-resolution layer (~400-500 kbps
 * in slides mode) instead of the 1080p layer; big screens keep the top layer.
 * _KEY: the layers only depend on each other at key frames, which the SFU
 * needs to switch a subscriber between them.
 */
export const SHARE_CODEC = {
  codec: 'vp9',
  scalabilityMode: 'L2T3_KEY',
  backupCodec: 'vp8',
} as const;

/** VP9 SVC publishing is reliable in Chromium only. */
export function shareUsesVp9(ua: string): boolean {
  if (!ua) return false;
  if (/Firefox\//.test(ua) || /FxiOS|CriOS|EdgiOS/.test(ua)) return false;
  // Safari (incl. every iOS browser) has no Chrome/ token or is iOS WebKit.
  if (/iPhone|iPad|iPod/.test(ua)) return false;
  return /Chrome\/|Chromium\/|Edg\//.test(ua);
}

/**
 * Simulcast a screen share only when the capture is clearly bigger than the
 * low layer: otherwise both layers would be about the same size and the
 * teacher would encode the screen twice for nothing (small window shares,
 * Safari captures without size hints that come out small). Unknown size →
 * single layer. Compares the shorter side, as LiveKit scales layers by it.
 */
export function screenShareSimulcastFor(width: number | undefined, height: number | undefined): boolean {
  if (!width || !height) return false;
  const low = SCREEN_SHARE.layers[0];
  return Math.min(width, height) >= Math.min(low.width, low.height) * 1.25;
}

/**
 * Video mode (teacher's "Video" toggle in the share controls, manual only):
 * the share is a playing video. Capped at 720p and 24 fps (capture
 * constraints), contentHint `motion`, ≤1.5 Mbps. Resolution is still kept
 * under pressure (frame rate drops first) so text in the video stays legible.
 * Share audio is published as before (music preset).
 */
// 2026-12-01: smooth mode 1080p at 30 fps (was 720p24); the low layer stays light.
export const SCREEN_SHARE_VIDEO_MODE = {
  capture: { frameRate: { ideal: 30, max: 30 }, height: { max: 1080 }, width: { max: 1920 } },
  top: { maxBitrate: 2_500_000, maxFramerate: 30 },
  low: { maxBitrate: 1_000_000, maxFramerate: 24 },
  degradationPreference: 'maintain-resolution',
  contentHint: 'motion',
} as const;

export type ShareProfile = {
  capture: { frameRate: { ideal: number; max: number }; height?: { ideal?: number; max?: number }; width?: { ideal?: number; max?: number } };
  top: { maxBitrate: number; maxFramerate: number };
  low: { maxBitrate: number; maxFramerate: number };
  degradationPreference: 'maintain-framerate' | 'maintain-resolution';
  contentHint: 'motion' | 'detail';
};

/** Capture / encoder settings for a share: slides (default) or video mode. */
/**
 * Slides mode (video mode off), 2026-10-23: frame-rate ceiling 15 fps.
 * Chrome's screen capturer is already change-driven (a still slide produces
 * almost no frames, so the static case is adaptive for free, with no pixel
 * diffing on the teacher's CPU); the ceiling caps what scrolling, pointer
 * moves and whiteboard strokes cost. Playing video belongs in video mode.
 * AV1 is not used: see docs/archive/BANDWIDTH.md (Oct 16 measurements) (screen share codecs).
 */
export const SLIDES_MAX_FPS = 15;

export function shareProfile(videoMode: boolean): ShareProfile {
  if (activeProfile === 'low') return videoMode ? LOW_SHARE_VIDEO_MODE : LOW_SHARE_SLIDES;
  if (staffQuality) return videoMode ? STAFF_SHARE_VIDEO_MODE : STAFF_SHARE_SLIDES;
  if (videoMode) return SCREEN_SHARE_VIDEO_MODE;
  const low = SCREEN_SHARE.layers[0];
  return {
    capture: {
      frameRate: { ideal: SLIDES_MAX_FPS, max: SLIDES_MAX_FPS },
      width: { ideal: SCREEN_SHARE.capture.width.ideal },
      height: { ideal: SCREEN_SHARE.capture.height.ideal },
    },
    top: { maxBitrate: SCREEN_SHARE.encoding.maxBitrate, maxFramerate: SLIDES_MAX_FPS },
    low: { maxBitrate: low.maxBitrate, maxFramerate: Math.min(low.maxFramerate, SLIDES_MAX_FPS) },
    degradationPreference: 'maintain-resolution',
    contentHint: 'detail',
  };
}

/**
 * New RTCRtpSender encodings for a share profile. Simulcast encodings are
 * ordered low → high, so the last one is the top layer; a single encoding is
 * the top layer. Everything else on each encoding (rid, active, scale) is kept.
 */
export function shareEncodingsFor<E extends { maxBitrate?: number; maxFramerate?: number }>(
  encodings: E[],
  videoMode: boolean
): E[] {
  const p = shareProfile(videoMode);
  return encodings.map((e, i) => {
    const layer = i === encodings.length - 1 ? p.top : p.low;
    return { ...e, maxBitrate: layer.maxBitrate, maxFramerate: layer.maxFramerate };
  });
}

// ------------------------------------------------------------ media profile

/**
 * Deployment-wide media profile (MEDIA_PROFILE on the server, handed to every
 * client with its LiveKit token):
 * - 'standard': the settings above.
 * - 'low': for servers with little egress bandwidth or CPU (a small VPS, a
 *   shared school uplink). The SFU forwards the teacher's streams to every
 *   student, so its egress is roughly students × these bitrates: the teacher
 *   camera drops to one 180p layer (~120 kbps), slides to 10 fps at ≤1 Mbps,
 *   video mode to 720p15 ≤800 kbps, student cameras to ≤100 kbps; students
 *   start in data-saver "low" (they can still change it).
 * See docs/CONSTRAINED-DEPLOY.md for the numbers.
 */
export type MediaProfile = 'standard' | 'low';

export function parseMediaProfile(v: unknown): MediaProfile {
  return typeof v === 'string' && v.trim().toLowerCase() === 'low' ? 'low' : 'standard';
}

let activeProfile: MediaProfile = 'standard';

/** Set once per page from the token response, before anything is published. */
export function setMediaProfile(p: MediaProfile) {
  activeProfile = p;
}

export function mediaProfile(): MediaProfile {
  return activeProfile;
}

export const LOW_TEACHER_CAMERA = {
  capture: { width: { ideal: 320 }, height: { ideal: 180 }, frameRate: { ideal: 12, max: 12 } },
  encoding: { maxBitrate: 120_000, maxFramerate: 12 },
  simulcast: false,
  layers: [] as Layer[],
} as const;

export const LOW_STUDENT_CAMERA = {
  capture: { width: { ideal: 320 }, height: { ideal: 180 }, frameRate: { ideal: 10, max: 10 } },
  encoding: { maxBitrate: 80_000, maxFramerate: 10 },
  simulcast: false,
} as const;

/** Low-profile share: same capture (text stays sharp), fewer frames and bits. */
export const LOW_SCREEN_SHARE = {
  ...SCREEN_SHARE,
  encoding: { maxBitrate: 1_000_000, maxFramerate: 10 },
  layers: [{ width: 1280, height: 720, maxBitrate: 600_000, maxFramerate: 10 }] satisfies Layer[],
} as const;

export const LOW_SHARE_SLIDES: ShareProfile = {
  capture: { frameRate: { ideal: 10, max: 10 }, width: { ideal: 1920 }, height: { ideal: 1080 } },
  top: { maxBitrate: 1_000_000, maxFramerate: 10 },
  low: { maxBitrate: 600_000, maxFramerate: 10 },
  degradationPreference: 'maintain-resolution',
  contentHint: 'detail',
};

export const LOW_SHARE_VIDEO_MODE: ShareProfile = {
  capture: { frameRate: { ideal: 15, max: 15 }, height: { max: 720 }, width: { max: 1280 } },
  top: { maxBitrate: 800_000, maxFramerate: 15 },
  low: { maxBitrate: 500_000, maxFramerate: 15 },
  degradationPreference: 'maintain-resolution',
  contentHint: 'motion',
};

// ------------------------------------------------------- staff meetings

/**
 * Staff meetings (Dec 11 Part 6, owner: "video quality and share quality
 * should be on a higher side ... as compared to the general classes"). A
 * meeting is a few dozen teachers, not a class of hundreds, so the SFU's
 * egress (people x bitrate) stays small. Adaptive stream and dynacast still
 * send phones and small tiles the lower layers. The server's 'low' media
 * profile (a constrained server) wins over this.
 */
let staffQuality = false;

/** Set once per page from the token response (`staffMeeting`), before anything is published. */
export function setStaffMeetingQuality(on: boolean) {
  staffQuality = on;
}

export function staffMeetingQuality(): boolean {
  return staffQuality && activeProfile !== 'low';
}

/** Presenter / co-presenter camera: 720p30 (classes: 540p24), with 360p and 180p layers. */
export const STAFF_PRESENTER_CAMERA = {
  capture: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
  encoding: { maxBitrate: 1_700_000, maxFramerate: 30 },
  simulcast: true,
  layers: [
    { width: 320, height: 180, maxBitrate: 150_000, maxFramerate: 15 },
    { width: 640, height: 360, maxBitrate: 500_000, maxFramerate: 24 },
  ] as Layer[],
} as const;

/**
 * Joining teacher camera: 360p24 (students: 180p12) with a 180p layer.
 * Everyone sees everyone in a staff meeting, so the gallery's small tiles
 * take the 180p layer (adaptive stream) and only large tiles the 360p one.
 */
export const STAFF_JOINER_CAMERA = {
  capture: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 24 } },
  encoding: { maxBitrate: 500_000, maxFramerate: 24 },
  simulcast: true,
  layers: [{ width: 320, height: 180, maxBitrate: 140_000, maxFramerate: 15 }] as Layer[],
} as const;

/** Share top layer up to 6 Mbps (classes 3.5); the 720p fallback layer 1.8 Mbps. */
export const STAFF_SCREEN_SHARE = {
  ...SCREEN_SHARE,
  encoding: { maxBitrate: 6_000_000, maxFramerate: 30 },
  layers: [{ width: 1280, height: 720, maxBitrate: 1_800_000, maxFramerate: 24 }] satisfies Layer[],
} as const;

/** Slides: 24 fps (classes 15) so scrolling and pointer moves stay smooth; text stays sharp. */
export const STAFF_SHARE_SLIDES: ShareProfile = {
  capture: { frameRate: { ideal: 24, max: 30 }, width: { ideal: 2560 }, height: { ideal: 1440 } },
  top: { maxBitrate: 6_000_000, maxFramerate: 24 },
  low: { maxBitrate: 1_800_000, maxFramerate: 24 },
  degradationPreference: 'maintain-resolution',
  contentHint: 'detail',
};

/** Video mode: 1080p30 at up to 4.5 Mbps (classes 2.5). */
export const STAFF_SHARE_VIDEO_MODE: ShareProfile = {
  capture: { frameRate: { ideal: 30, max: 30 }, height: { max: 1080 }, width: { max: 1920 } },
  top: { maxBitrate: 4_500_000, maxFramerate: 30 },
  low: { maxBitrate: 1_500_000, maxFramerate: 30 },
  degradationPreference: 'maintain-resolution',
  contentHint: 'motion',
};

export function teacherCamera() {
  if (activeProfile === 'low') return LOW_TEACHER_CAMERA;
  return staffQuality ? STAFF_PRESENTER_CAMERA : TEACHER_CAMERA;
}

export function studentCamera() {
  if (activeProfile === 'low') return LOW_STUDENT_CAMERA;
  return staffQuality ? STAFF_JOINER_CAMERA : STUDENT_CAMERA;
}

export function screenShare() {
  if (activeProfile === 'low') return LOW_SCREEN_SHARE;
  return staffQuality ? STAFF_SCREEN_SHARE : SCREEN_SHARE;
}

export function cameraProfile(isTeacher: boolean) {
  return isTeacher ? teacherCamera() : studentCamera();
}
