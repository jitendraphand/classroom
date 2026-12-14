'use client';

import { measureSession } from '@/lib/resumeGuard';
import { setMeetingMode, useWords } from './meetingMode';
import { staffJoinPath } from '@/lib/staffJoinPaths';
import { TeacherHold, TeacherPulse } from './TeacherHold';
import { TeacherNetGuard } from './TeacherNetGuard';
import { forgetMediaChoice, initialMedia, recallMediaChoice, rememberMediaChoice } from '@/lib/mediaChoice';
import {
  classEndedCopy,
  classSummaryFacts,
  finishCopy,
  finishFromState,
  type ClassSummaryRow,
  type FinishReason,
} from '@/lib/classFinish';
import {
  classEndedNoted,
  noteClassEnded,
  onceCached,
  preferFinish,
  verdictFromProbe,
  type ProbeBody,
  type ProbeHit,
} from '@/lib/classEnded';
import { distinctConnectedStudents } from '@/lib/connectedStudents';
import { freshTakeovers, takeoverToastText } from '@/lib/deviceTakeover';
import { useMicDuck } from './useMicDuck';
import { CLASS_FINISHED_EVENT } from '@/lib/classFinishEvent';
import dynamic from 'next/dynamic';
import {
  LiveKitRoom,
  RoomAudioRenderer,
  useTracks,
  VideoTrack,
  useLocalParticipant,
  useRoomContext,
  useRemoteParticipants,
} from '@livekit/components-react';
import '@livekit/components-styles';
import {
  Track,
  LocalVideoTrack,
  LocalAudioTrack,
  RoomEvent,
  ParticipantEvent,
  ConnectionQuality,
  ConnectionState,
  DisconnectReason,
  AudioPresets,
  VideoPreset,
  type LocalTrackPublication,
  type Participant,
  type TrackPublication,
  type RemoteParticipant,
} from 'livekit-client';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { keepShareAudio } from '@/lib/audioPolicy';
import {
  stuckReconnectMs,
  teacherRejoinDelayMs,
  REJOIN_TOKEN_TIMEOUT_MS,
  tokenReusableForRejoin,
  stopRetrying,
  livekitAnswers,
  classroomReconnectPolicy,
  connectRetryDelayMs,
  isOwnStaleDuplicate,
  rejoinDelayMs,
  rejoinOutcome,
  shouldAutoRejoin,
} from '@/lib/rejoinPolicy';
import { SESSION_CHECK_EVENT, SESSION_ENDED_EVENT, isEndedReason, loginHref } from '@/lib/sessionClient';
import { useRoomState, type RosterInfo } from '@/hooks/useRoomState';
import { StaffTalkTeacher, StudentTeacherMicPrivacy } from './StaffTalkTeacher';
import { isMicHidden } from './MicBadge';
import type { TeacherTalkView } from '@/lib/staffTalkLogic';
import { compactViewport, studentChatBox, usePseudoFullscreen, useViewport } from '@/hooks/useStudentLayout';
import { compactPersonLabel } from '@/lib/displayNames';
import { Controls } from './Controls';
import { LocalPreview } from './LocalPreview';
import { useDrawingActions } from './drawActions';
import { WhiteboardMeetingBar } from './MeetingBar';
import { MEETING_BAR_PX, SHARE_POSITION_NOTICE_KEY, inlineShareDockHint, sharePositionNoticeOpen } from '@/lib/shareChrome';
import { ZoomPanSurface } from './ZoomPanSurface';
import { WhiteboardHost, WhiteboardViewer, forgetBoardOfOtherClass, hasSavedBoard } from './Whiteboard';
import { useChatThread } from './chatThread';
// Chat UI loads on first open (the thread hook above keeps unread counts live).
const ChatView = dynamic(() => import('./Chat').then((m) => m.ChatView), { ssr: false });
import { useMicBlockedReport } from './useMicBlockedReport';
import { micBlockedLabel, micBlockedTitle } from '@/lib/micBlocked';
import { enterFullscreen, exitFullscreenIfActive, fullscreenSupported, isFullscreenNow, useStudentFocus } from './useStudentFocus';

import { useScreenWakeLock } from './useScreenWakeLock';
import { PermissionBanner } from './PermissionBanner';
import { queryMediaPermission, requestPermissionFromTap, requestSeparatePermission, type MediaAccessIssue } from '@/lib/permissions';
import { countFocusAlerts, focusLabel, fullscreenGate, fullscreenGateText, isFocusAlert } from '@/lib/focusStatus';
import { FloatingPanel } from './FloatingPanel';
import { WB_TOOL_CLEAR_PX, shareControlsPlacement, showLocalSharePreview } from '@/lib/floatGeometry';
import { isRosterDropped, selectTeacherVideos, videoHidden } from '@/lib/droppedVideos';
import { candidateScreens, classTabOnCapturedScreen, surfaceFromTrack, windowPositionsTrusted } from '@/lib/screenMask';
import { maskPipelineSupported, resolveScreenGeometry, startMaskPipeline, type MaskPipeline } from '@/lib/screenMaskPipeline';
import { fullscreenAskedBefore, rememberFullscreenAnswer } from '@/lib/fullscreenAsk';
import { dropParkedShare, hasParkedShare, parkShare as parkShareForRejoin, takeParkedShare, type ParkedShare } from '@/lib/sharePark';
import {
  InlineShareDock,
  TeacherShareHud,
  beginShareControls,
  preopenShareControls,
  supportsDocumentPip,
  type ShareControlSurface,
  type TeacherShareHudProps,
} from './TeacherShareHud';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { pageTitle, useTabTitle } from '@/hooks/useDocumentTitle';
import { PageLoading } from '@/components/ui/Skeleton';
import { IconHand, IconScreen, IconVideo } from '@/components/ui/Icons';
import {
  sortRoster,
  studentCapForSlots,
  teacherTabTitle,
  videosShown,
  type PanelSlots,
} from '@/lib/classSlots';
import { cn } from '@/lib/cn';
import {
  closeAllSideWindows,
  closeSideWindow,
  closeSideWindowObject,
  sideWindow,
  sideWindows,
} from './shareSideWindows';
import { MIC_LOCKED_NO_TEACHER } from '@/lib/teacherPresenceLogic';
import {
  roomApiUrl,
  roomFetch,
  rememberClassroomRole,
  getClassroomRole,
  claimTeacherTab,
  isSchoolStudentTab,
  markSchoolStudentTab,
  studentHomePath,
} from '@/lib/classroomClient';
import { forwardActivityFrom, setLiveSession } from '@/lib/liveSession';
import {
  parseMediaProfile,
  screenShare,
  screenShareSimulcastFor,
  setMediaProfile,
  setStaffMeetingQuality,
  shareEncodingsFor,
  shareProfile,
  studentCamera,
  SHARE_CODEC,
  shareUsesVp9,
} from '@/lib/videoQuality';
import { effectiveCamWanted } from '@/lib/camOnDemand';
import { CAMERA_STANDBY_GRACE_MS, cameraDeviceNeeded, cameraReportedOn } from '@/lib/cameraStandby';
import { useTrueWithGrace } from '@/hooks/useTrueWithGrace';
import { usePageHidden } from '@/hooks/usePageHidden';
import { BACKGROUND_VIDEO_PAUSE_MS, spotlightCameraWanted } from '@/lib/dataSaver';
import { useHiddenFor } from '@/hooks/useHiddenFor';
import { useShareSnapshots } from './useShareSnapshots';
import { nextOverlaySlots } from '@/lib/videoGrid';
import { SlideSnapshotStage } from './SlideSnapshotStage';
import { useDataSaver } from '@/hooks/useDataSaver';
import { TeacherMediaDemand } from './TeacherMediaDemand';
import { ClassInfoButton } from './ClassInfoButton';
import { FeedbackForm } from './FeedbackForm';
import { SpotlightFloat } from './SpotlightFloat';
import { clientConnectDelayMs, isCancelledConnect, isNegotiationError } from '@/lib/joinPacingLogic';
import { clog, errorName, startClientLog, stopClientLog } from '@/lib/clientLog';
import { ClientTelemetry } from './ClientTelemetry';
import {
  nextStudentVideoMode,
  parseStudentVideoMode,
  studentVideoModeLabel,
  studentVideoModeShortLabel,
  type StudentVideoMode,
} from '@/lib/studentVideoMode';
import {
  HEARTBEAT_INTERVAL_MS,
  heartbeatPeriodMs,
  LOST_GRACE_MS,
  STUDENT_GONE_GRACE_MS,
  nextPresencePhase,
  type PresencePhase,
} from '@/lib/studentPresenceLogic';

/** Wait the server-assigned connect slot (lib/joinPacingLogic). */
import { SelectivePublisher } from './SelectivePublisher';
import { ClassAudioUnlock } from './ClassAudioUnlock';
import { StudentMediaPrivacy } from './StudentMediaPrivacy';
import { TeacherCameraFloat, TeacherStageCamera } from './TeacherCameraFloat';
import { MeetingGallery } from './MeetingGallery';
import { naturalSortBy } from '@/lib/naturalSort';
import { TeacherPeersFloat } from './TeacherPeersFloat';
import { TeacherRoster } from './TeacherRoster';
import { TrackBackdrop } from './FitVideo';
import { reportMediaBlock } from '@/lib/mediaBlockClient';
import { CameraPicker, listCameraOptions } from './CameraPicker';
import { setCameraChoice, type CameraChoice } from '@/lib/cameraChoice';
import { TileBar, TileControlsProvider, type TileView } from './TileControls';
import { MIC_HELD_FOR_VIDEO_NOTE, VIDEO_HEADPHONES_NOTE, type MicRule } from '@/lib/micRules';
import { enqueueLocalPublish, safeStop } from './localPublish';
import { primeVoiceAudio } from '@/lib/audio/voiceProcessor';
import { TEACHER_BEAT_MS } from '@/lib/teacherLinkLogic';
import { AudioRouting } from './AudioRouting';

import { useMicLive } from './useMicLive';
import { hasPresenterOwnShare, isPresenterParticipant, isTeacherParticipant, useCoPresenterShare, useHasTeacherScreen, useTeacherLive } from './participantRoles';
import { shareLog, shareOrderAfter, watchShareFocus } from '@/lib/shareDebug';
import { ASK_MS, ASK_TITLE, decodeUnmutePacket, unmuteAnswerNote, type UnmuteAnswer } from '@/lib/unmuteAsk';
import { SIGNAL_TOPIC, senderKind } from '@/lib/realtimePackets';
import { SHARE_NEEDS_PIP } from '@/lib/mediaVisibility';
import { CAMERA_ASK_TITLE, cameraAnswerNote, decodeCameraPacket, type CameraAnswer } from '@/lib/cameraAsk';
import { rosterMicState } from '@/lib/speakingRules';
import { YoutubeStage, YoutubeStartDialog, useYoutubeView } from './YoutubeStage';
import { TOOLBAR_CLOSED_INPAGE, askNotifyPermissionOnce, showToolbarClosedNotice } from '@/lib/shareToolbarNotice';

function sleepConnectDelay(body: unknown): Promise<void> {
  const ms = clientConnectDelayMs(body);
  return ms > 0 ? new Promise((r) => window.setTimeout(r, ms)) : Promise.resolve();
}

type TokenPayload = {
  token: string;
  url: string;
  identity: string;
  canPublishVideo: boolean;
  visibleIdentities: string[];
  mutedByTeacher: boolean;
  /** Server MEDIA_PROFILE (lib/videoQuality): applied before anything is published. */
  mediaProfile?: string;
};

function ParticipantGrid({
  isTeacher,
  localPreview,
  teacherIdentities,
  visibleIdentities: _visibleIdentities,
  localShareSurface = '',
  onStopShare,
  entireShareInfo,
  hiddenIdentities = [],
  onShareScreen,
  onPrepareShare,
  onOpenWhiteboard,
}: {
  /** Teacher, nothing shared: quick starts shown on the empty stage. */
  onShareScreen?: () => void;
  onPrepareShare?: () => void;
  onOpenWhiteboard?: () => void;
  entireShareInfo?: EntireShareInfo;
  /** What this teacher tab is capturing; decides whether the local share may be previewed. */
  localShareSurface?: string;
  onStopShare?: () => void;
  visibleIdentities: string[];
  isTeacher: boolean;
  localPreview: ReactNode;
  teacherIdentities: string[];
  /** Students the roster has already dropped. Their tracks are not shown. */
  hiddenIdentities?: readonly string[];
}) {
  const w = useWords();
  void _visibleIdentities;
  const hidden = new Set(hiddenIdentities);
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: false },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: true }
  );

  const teacherSet = useMemo(() => new Set(teacherIdentities), [teacherIdentities]);

  const screenShares = tracks.filter((t) => {
    if (t.source !== Track.Source.ScreenShare) return false;
    if (hidden.has(t.participant.identity)) return false;
    // Only the teacher (or a staff meeting's co-presenter, Dec 11) shares a
    // screen (students have no screen-share grant); never render anyone else's.
    if (t.participant.isLocal) return isTeacher;
    return isPresenterParticipant(t.participant, teacherSet);
  });

  const cameras = tracks.filter((t) => {
    if (t.source !== Track.Source.Camera || t.participant.isLocal) return false;
    if (hidden.has(t.participant.identity)) return false;
    // Only teacher remote videos. Students never see other students; the
    // teacher sees student cameras once, in the docked Class panel
    // (TeacherPeersFloat, with the 2/4/6 mosaic), not again on the stage.
    return isTeacherParticipant(t.participant, teacherSet);
  });

  const hasScreen = screenShares.length > 0;

  if (!hasScreen && cameras.length === 0) {
    // Teacher: until a share, the stage offers the two ways to fill it; the
    // teacher's own camera preview lives only in the docked Class panel.
    if (isTeacher)
      return (
        <div className="stage-empty flex min-h-0 flex-1 items-center justify-center p-6">
          <div className="max-w-sm text-center">
            <p className="font-semibold text-white">Nothing is shared yet</p>
            <p className="mt-1 text-sm text-slate-400">Share your screen or open the whiteboard to fill this space for everyone.</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {onShareScreen && (
                <Button data-no-auto-fullscreen onPointerDown={onPrepareShare} onClick={onShareScreen}>
                  Share screen
                </Button>
              )}
              {onOpenWhiteboard && (
                <Button variant="secondary" onClick={onOpenWhiteboard}>
                  Open whiteboard
                </Button>
              )}
            </div>
          </div>
        </div>
      );
    return (
      <div className="flex min-h-0 flex-col gap-3">
        <EmptyState
          icon={<IconVideo size={28} />}
          title="Waiting for live video"
          description={
            w(
              isTeacher
                ? 'Student cameras are in the Class panel. Share your screen to fill this stage.'
                : 'When your teacher shares a camera or screen, it will appear here.'
            )
          }
          className="min-h-[28vh]"
        />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          <div>{localPreview}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-col gap-3">
      {hasScreen && (
        <div
          className={cn(
            'stage-primary grid min-h-0 flex-1 gap-0 sm:gap-3',
            screenShares.length > 1 ? 'lg:grid-cols-2' : 'grid-cols-1',
            'h-full'
          )}
        >
          {screenShares.map((t) =>
            t.participant.isLocal && !showLocalSharePreview(localShareSurface) ? (
              <EntireScreenShareCard
                key={`${t.participant.identity}-${t.source}`}
                onStop={onStopShare}
                info={entireShareInfo}
              />
            ) : (
            <TeacherShareTile key={`${t.participant.identity}-${t.source}`} trackRef={t} />
            )
          )}
        </div>
      )}

      {/* While the teacher shares, the teacher's own tile lives only in the
          docked Class panel (TeacherPeersFloat); a second copy here would
          squeeze under the dock. */}
      {!(isTeacher && hasScreen) && (
      <div
        className={cn(
          'stage-strip grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4',
          hasScreen && 'max-h-[28vh]'
        )}
      >
        {cameras.map((t) => {
          const speaking = t.participant.isSpeaking && !isMicHidden(t.participant.identity);
          return (
            <div
              key={`${t.participant.identity}-${t.source}`}
              className={cn(
                'video-tile aspect-video',
                hasScreen && 'max-h-36',
                speaking && 'video-tile-speaking'
              )}
            >
              {t.publication?.track ? (
                <>
                  <TrackBackdrop trackRef={t} />
                  <VideoTrack trackRef={t} className="fit-video-fg" />
                </>
              ) : (
                <div className="flex h-full items-center justify-center bg-gradient-to-br from-surface-3 to-ink-950">
                  <Avatar name={t.participant.name || t.participant.identity} size="lg" />
                </div>
              )}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-1 bg-gradient-to-t from-black/70 to-transparent p-2.5">
                <span className="tile-name-room truncate text-xs font-medium">
                  {t.participant.name || t.participant.identity}
                </span>
              </div>
              <TileBar identity={t.participant.identity} />
            </div>
          );
        })}
        {!isTeacher && <div className={hasScreen ? 'max-h-36' : undefined}>{localPreview}</div>}
      </div>
      )}
    </div>
  );
}

/**
 * Teacher's own stage during an entire-screen (or unknown-surface) share.
 * Playing the local capture here would be captured again, recursively (the
 * "infinite tunnel"), so the teacher gets a static card instead. Students,
 * admin tiles and the observer render the remote track and are unaffected.
 */
export type EntireShareInfo = {
  /** Share controls (hands, chat, roster) are docked in this tab, not floating on the screen. */
  controlsInTab: boolean;
  hands: number;
  /** Chrome/Edge: students see a frozen picture of the screen while this tab is in front. */
  freeze?: boolean;
};

function EntireScreenShareCard({ onStop, info }: { onStop?: () => void; info?: EntireShareInfo }) {
  const controlsInTab = info?.controlsInTab ?? true;
  const hands = info?.hands ?? 0;
  return (
    <div
      className="video-tile relative flex h-full min-h-0 w-full items-center justify-center overflow-hidden bg-ink-950 p-4"
      style={controlsInTab ? { paddingTop: '5.5rem', paddingBottom: '6.5rem' } : undefined}
    >
      <div className="max-h-full w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/10 bg-surface-1/90 p-5 text-center shadow-lift">
        <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-brand-500/20 text-brand-300">
          <IconScreen size={20} />
        </div>
        <p className="font-display text-base font-semibold">You&apos;re sharing your entire screen</p>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
          Students see your screen live. Your own preview is hidden here so it is not captured again.
        </p>
        <p
          className={cn('mt-2 rounded-lg px-3 py-2 text-xs font-semibold leading-relaxed', info?.freeze ? 'bg-sky-500/15 text-sky-100' : 'bg-amber-500/15 text-amber-100')}
          data-testid="share-freeze-note"
        >
          {info?.freeze
            ? 'While you are in this tab, students see the last picture of your screen, paused. It goes live again as soon as you switch back to what you are sharing.'
            : 'Students can see this tab while it is on the shared screen. Switch back quickly, or keep this tab on another monitor. (Chrome and Edge pause the picture for students instead.)'}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          {controlsInTab
            ? 'Raised hands, chat and the roster are in Share controls in this tab. Keep this tab where you can reach it (beside your slides or on a second monitor) instead of minimising it; the tab title shows new hands and messages.'
            : 'Share controls float on your screen (hidden from students), so raised hands, chat and the roster stay in reach while you present.'}
        </p>
        {hands > 0 && (
          <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-2xs font-semibold text-amber-200">
            <IconHand size={12} />
            {hands} raised {hands === 1 ? 'hand' : 'hands'}
          </p>
        )}
        {onStop && (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button variant="danger" size="sm" onClick={onStop}>
              <IconScreen size={14} />
              Stop sharing
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function TeacherShareTile({ trackRef }: { trackRef: ReturnType<typeof useTracks>[number] }) {
  const t = trackRef;
  return (
    <div className="video-tile relative min-h-0 h-full w-full overflow-hidden bg-black">
      <div className="relative h-full w-full">
        {t.publication?.track ? (
          <VideoTrack trackRef={t} className="h-full w-full object-contain" />
        ) : (
          <div className="flex h-full items-center justify-center bg-ink-900 text-slate-400">
            No screen
          </div>
        )}
      </div>
      <div className="pointer-events-none absolute bottom-2 left-2 z-20 flex items-center gap-2 rounded-lg bg-black/65 px-2.5 py-1 text-xs backdrop-blur">
        <Avatar
          name={t.participant.name || t.participant.identity}
          size="sm"
          className="!h-5 !w-5 !text-[9px]"
        />
        <span>
          {t.participant.name || t.participant.identity}
          {' · screen'}
          {t.participant.isLocal ? ' (you)' : ''}
        </span>
      </div>
    </div>
  );
}

/** How long a share-control notice stays up. */
const HUD_NOTICE_MS = 12_000;

export function TeacherScreenStage({ teacherIdentities, zoomable = false, drawing = false }: { teacherIdentities: string[]; zoomable?: boolean; drawing?: boolean }) {
  const tracks = useTracks(
    [{ source: Track.Source.ScreenShare, withPlaceholder: false }],
    { onlySubscribed: true }
  );
  const teacherSet = useMemo(() => new Set(teacherIdentities), [teacherIdentities]);
  const screens = tracks.filter((t) => {
    if (t.source !== Track.Source.ScreenShare) return false;
    if (t.participant.isLocal) return false;
    return isPresenterParticipant(t.participant, teacherSet);
  });

  if (screens.length === 0) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-ink-950 text-slate-400">
        <IconScreen size={32} />
        <p className="text-sm">Waiting for teacher screen…</p>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full bg-black">
      {screens.map((t) => (
        <div key={`${t.participant.identity}-${t.source}`} className="absolute inset-0">
          {(() => {
            const content = (
              <div className="relative h-full w-full">
                {t.publication?.track ? (
                  <VideoTrack trackRef={t} className="h-full w-full object-contain" />
                ) : (
                  <div className="flex h-full items-center justify-center text-slate-400">No screen</div>
                )}
              </div>
            );
            // Students: local pinch / wheel zoom (one finger draws while drawing is allowed).
            return zoomable ? <ZoomPanSurface panWithOneFinger={!drawing}>{content}</ZoomPanSurface> : <div className="relative h-full w-full">{content}</div>;
          })()}
        </div>
      ))}
    </div>
  );
}

/** True when the browser exposes getDisplayMedia (required for screen share). */
function canShareScreen(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function'
  );
}

/** Human-readable reason when screen share fails or is unavailable. */
function screenShareErrorMessage(err: unknown): string {
  if (!canShareScreen()) {
    return 'This browser cannot share a screen. iPhone, iPad, and Android browsers do not support screen capture. Use a computer, or the Classroom Android app.';
  }
  const name =
    err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
  const msg = err instanceof Error ? err.message : String(err || '');
  if (name === 'NotAllowedError' || /permission|denied|not allowed/i.test(msg)) {
    return 'Screen share was blocked or cancelled. Allow screen sharing when prompted, then try again.';
  }
  if (name === 'NotSupportedError' || /not supported|getDisplayMedia/i.test(msg)) {
    return 'Screen share is not supported in this browser. Use desktop Chrome, Edge, or Firefox, or the Classroom Android app.';
  }
  if (name === 'AbortError' || /abort|cancel/i.test(msg)) {
    return 'Screen share was cancelled.';
  }
  if (name === 'NotFoundError') {
    return 'No screen was selected.';
  }
  if (name === 'SecurityError' || (typeof window !== 'undefined' && window.isSecureContext === false)) {
    return 'Screen share needs a secure https page. Open the class from the https address.';
  }
  return 'Could not start screen share. Try again, or use desktop Chrome, Edge, Firefox, or Safari.';
}

/** 'monitor' | 'window' | 'browser' | '' (browser does not report it). */
/**
 * Entire-screen freeze check: true while the classroom tab is in front and
 * focused on the captured screen (lib/screenMask classTabOnCapturedScreen).
 */
function classTabFreeze(media: MediaStreamTrack, screens: Awaited<ReturnType<typeof resolveScreenGeometry>>): () => boolean {
  return () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible' || !document.hasFocus()) return false;
    const { width = 0, height = 0 } = media.getSettings();
    return classTabOnCapturedScreen({
      isExtended: (window.screen as Screen & { isExtended?: boolean }).isExtended,
      screens,
      tabCenter: { x: window.screenX + window.outerWidth / 2, y: window.screenY + window.outerHeight / 2 },
      frame: { width, height },
    });
  };
}

function displaySurfaceOf(track: MediaStreamTrack | null | undefined): string {
  if (!track) return '';
  try {
    // Missing displaySurface → track label → otherwise 'monitor' (fail closed).
    return surfaceFromTrack(
      (track.getSettings() as MediaTrackSettings & { displaySurface?: string }).displaySurface,
      track.label
    );
  } catch {
    return 'monitor';
  }
}

const MONITOR_SHARE_HINT =
  'Entire screen: this browser cannot hide a floating window from the capture, so Share controls (raised hands, chat, roster) stay in this tab. Keep it beside what you present instead of minimising it. Chrome or Edge can float them.';
const MONITOR_SCREENS_HINT =
  'Several monitors: Share controls can float on your screen once you allow "Window management" (so they can be hidden from students). Until then they stay in this tab — allow it, then start the share again.';
const MONITOR_POSITION_HINT =
  'Entire screen on a system that does not report window positions (Linux on Wayland): Share controls stay in this tab so students never see them. Keep this tab in reach to see hands and chat.';
const MONITOR_UNSAFE_HINT =
  'Share controls moved into this tab because their spot on the shared screen could not be tracked (students must never see them). Raised hands, chat and the roster are here; the tab title shows new hands and messages.';

type MaskFallback = '' | 'unsupported' | 'screens' | 'unsafe' | 'position';

function isSharePermissionError(err: unknown): boolean {
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
  return name === 'NotAllowedError' || name === 'AbortError';
}

/**
 * Start the capture prompt. Called synchronously from the click, before any
 * await, so the browser still treats it as a user gesture. Rich hints are
 * attempted first; permission errors are not retried. Safari skips resolution
 * constraints because specifying them captures a tiny frame.
 */
/**
 * Display-media audio constraints. Processing is off (it is a video's audio,
 * not a voice). `restrictOwnAudio` keeps this tab's own output (students'
 * voices) out of a system-audio capture, so students do not hear an echo of
 * themselves; `suppressLocalAudioPlayback: false` keeps a shared tab audible
 * for the teacher. Browsers ignore members they do not know.
 */
const SCREEN_SHARE_AUDIO_CAPTURE = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  restrictOwnAudio: true,
  suppressLocalAudioPlayback: false,
} as MediaTrackConstraints;

/** adaptiveStream pixel density: 1 on phones (bandwidth), the screen's ratio elsewhere. */
function subscriberPixelDensity(): number | 'screen' {
  if (typeof window === 'undefined') return 'screen';
  try {
    const coarse = window.matchMedia?.('(pointer: coarse)').matches;
    const small = Math.min(window.screen?.width || 0, window.screen?.height || 0) < 600;
    return coarse && small ? 1 : 'screen';
  } catch {
    return 'screen';
  }
}

function captureScreen(videoMode = false): Promise<MediaStream> {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const safari = /safari/i.test(ua) && !/chrome|chromium|crios|edg|android|fxios/i.test(ua);
  // Safari has no display-media audio; asking for it can reject the call.
  const bare = () =>
    navigator.mediaDevices.getDisplayMedia({ video: true, audio: !safari ? SCREEN_SHARE_AUDIO_CAPTURE : false });
  if (safari) return bare();

  // Bring the shared tab / window to the front when the share starts (Dec 3,
  // #96). Chrome / Edge 109+. The decision is made when the promise resolves,
  // in the same task (Chrome's documented pattern): a tab or window comes
  // forward, an entire screen has nothing to focus. Calling it up front as
  // well would throw (it may only be decided once).
  type Controller = { setFocusBehavior?: (b: 'focus-captured-surface' | 'no-focus-change') => void };
  let controller: Controller | undefined;
  try {
    const CC = (window as unknown as { CaptureController?: new () => Controller }).CaptureController;
    if (CC) controller = new CC();
  } catch {
    controller = undefined;
  }
  const decideFocus = (stream: MediaStream) => {
    const track = stream.getVideoTracks()[0];
    const surface = String((track?.getSettings?.() as { displaySurface?: string } | undefined)?.displaySurface ?? '');
    shareLog('picker done', { surface, controller: !!controller?.setFocusBehavior });
    // Only a tab or a window can be brought forward (the call throws for a screen).
    if (!controller?.setFocusBehavior || (surface !== 'browser' && surface !== 'window')) return stream;
    try {
      controller.setFocusBehavior('focus-captured-surface');
      shareLog('setFocusBehavior ok', 'focus-captured-surface');
    } catch (e) {
      /* already decided, or too late: the browser default applies */
      shareLog('setFocusBehavior failed', String(e));
    }
    return stream;
  };
  const withHints = {
    ...(controller ? { controller } : {}),
    video: { ...screenShare().capture, ...shareProfile(videoMode).capture },
    // Tab audio (any Chromium OS) or system audio (entire screen, Windows /
    // ChromeOS). The picker shows a "Share audio" checkbox; unticked = no track.
    audio: SCREEN_SHARE_AUDIO_CAPTURE,
    // The classroom tab is never offered: sharing it would mirror the page
    // (and any in-page share controls) back to the students.
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
    systemAudio: 'include',
    monitorTypeSurfaces: 'include',
  };

  try {
    const attempt = navigator.mediaDevices.getDisplayMedia(
      withHints as DisplayMediaStreamOptions
    );
    return attempt.then(decideFocus, (err: unknown) => {
      shareLog('getDisplayMedia with hints failed', String(err));
      if (isSharePermissionError(err)) throw err;
      return bare();
    });
  } catch (err) {
    if (isSharePermissionError(err)) return Promise.reject(err);
    return bare();
  }
}

/** A share parked behind the whiteboard is really stopped after this long. */
const PARK_MAX_MS = 20 * 60_000;

function screenCaptureLive(pub?: LocalTrackPublication | null): boolean {
  const media = pub?.track?.mediaStreamTrack;
  return !!media && media.readyState !== 'ended';
}

function RoomInner({
  code,
  isTeacher,
  canPublishVideo,
  mutedByTeacher,
  visibleIdentities,
  displayName,
  onVisibilityChange,
  onClassEnded,
  onFinished,
}: {
  code: string;
  isTeacher: boolean;
  canPublishVideo: boolean;
  mutedByTeacher: boolean;
  visibleIdentities: string[];
  displayName: string;
  onVisibilityChange: (v: boolean) => void;
  /** The class ended; teachers get that session's summary on the finished screen. */
  onClassEnded: (classSessionId: string | null, endedBy?: 'teacher' | 'admin') => void;
  /** Student: the class view stops for good (left / ended / removed / another device). */
  onFinished: (r: FinishReason) => void;
}) {
  const router = useRouter();
  const room = useRoomContext();
  // Staff meeting chat: only people really connected (a closed tab can leave
  // a seat marked admitted until the server notices).
  const remoteKey = useRemoteParticipants()
    .map((p) => p.identity)
    .sort()
    .join(',');
  const micLive = useMicLive(room);
  const { localParticipant, isMicrophoneEnabled: localMicLive } = useLocalParticipant();
  const [studentVideoMode, setStudentVideoMode] = useState<StudentVideoMode>(() => {
    if (typeof window === 'undefined') return 'both';
    try {
      return parseStudentVideoMode(sessionStorage.getItem(`student_video_mode_${code}`));
    } catch {
      return 'both';
    }
  });
  useEffect(() => {
    if (isTeacher) return;
    try {
      sessionStorage.setItem(`student_video_mode_${code}`, studentVideoMode);
    } catch {
      /* ignore */
    }
  }, [isTeacher, code, studentVideoMode]);
  /**
   * Local roster filter. A timestamp is stored only once the phase is already
   * `gone` (the grace has elapsed), so the filter must not add the grace again.
   * Video tiles read the same map.
   */
  const [droppedStudents, setDroppedStudents] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [reconnectingIds, setReconnectingIds] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!isTeacher || !room) return;
    type Mark = { phase: PresencePhase; since: number; signal: 'lost' | 'left'; postedLeft: boolean };
    const marks = new Map<string, Mark>();
    const timers = new Map<string, number>();
    // Quality Lost is a bad link, not a leave. It must not report /presence
    // left: under load that dropped people who were still in the room.
    const qualityLost = new Set<string>();
    const publish = () => {
      const dropped = new Map<string, number>();
      const reconnecting = new Set<string>(qualityLost);
      for (const [id, m] of marks) {
        if (m.phase === 'gone') {
          dropped.set(id, m.since);
          reconnecting.delete(id);
        } else if (m.phase === 'reconnecting') reconnecting.add(id);
      }
      setDroppedStudents(dropped);
      setReconnectingIds(reconnecting);
    };
    const report = (kind: 'joined' | 'left', identity: string, sid: string) => {
      void roomFetch(code, '/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identity, sid, kind }),
      }).catch(() => undefined);
    };
    const clearTimer = (id: string) => {
      const t = timers.get(id);
      if (t != null) window.clearTimeout(t);
      timers.delete(id);
    };
    const apply = (identity: string, signal: 'ok' | 'lost' | 'left', sid: string | undefined) => {
      clearTimer(identity);
      const now = Date.now();
      const cur = marks.get(identity);
      if (signal === 'ok') {
        if (cur?.postedLeft && sid) report('joined', identity, sid);
        if (cur) marks.delete(identity);
        publish();
        return;
      }
      if (cur?.phase === 'gone') return;
      const same = !!cur && cur.signal === signal;
      const since = same ? cur.since : now;
      const phaseIn: PresencePhase = same ? cur.phase : 'present';
      const next = nextPresencePhase(phaseIn, since, signal, now);
      let postedLeft = cur?.postedLeft ?? false;
      if (same && cur.phase === 'reconnecting' && next === 'reconnecting') {
        const grace = signal === 'left' ? STUDENT_GONE_GRACE_MS : LOST_GRACE_MS;
        const wait = Math.max(0, since + grace - now) + 40;
        timers.set(
          identity,
          window.setTimeout(() => apply(identity, signal, sid), wait)
        );
        return;
      }
      if (next === 'gone') {
        if (!postedLeft && sid) {
          report('left', identity, sid);
          postedLeft = true;
        }
        marks.set(identity, { phase: 'gone', since: now, signal, postedLeft });
        publish();
        return;
      }
      if (signal === 'left' && !postedLeft && sid) {
        report('left', identity, sid);
        postedLeft = true;
      }
      marks.set(identity, { phase: 'reconnecting', since, signal, postedLeft });
      const grace = signal === 'left' ? STUDENT_GONE_GRACE_MS : LOST_GRACE_MS;
      const wait = Math.max(0, since + grace - now) + 40;
      timers.set(
        identity,
        window.setTimeout(() => apply(identity, signal, sid), wait)
      );
      publish();
    };
    const onDisconnected = (p: RemoteParticipant) => {
      if (!p.identity?.startsWith('student_')) return;
      qualityLost.delete(p.identity);
      apply(p.identity, 'left', p.sid);
    };
    const onConnected = (p: RemoteParticipant) => {
      if (!p.identity?.startsWith('student_')) return;
      qualityLost.delete(p.identity);
      // Always tell the server, matching the previous join report. Clear
      // postedLeft first so apply('ok') does not send a second joined.
      if (p.sid) report('joined', p.identity, p.sid);
      const cur = marks.get(p.identity);
      if (cur) cur.postedLeft = false;
      apply(p.identity, 'ok', p.sid);
    };
    const onQuality = (quality: ConnectionQuality, p: Participant) => {
      if (p.isLocal || !p.identity?.startsWith('student_')) return;
      // An explicit disconnect owns the grace. A Lost/Excellent that follows
      // pagehide must not stretch it or undo the leave.
      if (marks.get(p.identity)?.signal === 'left') return;
      if (quality === ConnectionQuality.Lost) {
        qualityLost.add(p.identity);
        publish();
        return;
      }
      if (
        quality === ConnectionQuality.Excellent ||
        quality === ConnectionQuality.Good ||
        quality === ConnectionQuality.Poor
      ) {
        const recovered = qualityLost.delete(p.identity);
        const cur = marks.get(p.identity);
        if (cur?.signal === 'lost') apply(p.identity, 'ok', p.sid);
        else if (recovered) publish();
      }
    };
    room.on(RoomEvent.ParticipantDisconnected, onDisconnected);
    room.on(RoomEvent.ParticipantConnected, onConnected);
    room.on(RoomEvent.ConnectionQualityChanged, onQuality);
    return () => {
      room.off(RoomEvent.ParticipantDisconnected, onDisconnected);
      room.off(RoomEvent.ParticipantConnected, onConnected);
      room.off(RoomEvent.ConnectionQualityChanged, onQuality);
      for (const t of timers.values()) window.clearTimeout(t);
    };
  }, [isTeacher, room, code]);
  // Teacher (Dec 8): tell the admin's "Ongoing classes" card how this tab's
  // media connection is doing, every TEACHER_BEAT_MS and on every change
  // (lib/teacherLinkLogic). Leave records 'left' on the server (/leave).
  useEffect(() => {
    if (!isTeacher || !room) return;
    const mobile = (() => {
      try {
        return !!window.matchMedia?.('(pointer: coarse)').matches;
      } catch {
        return false;
      }
    })();
    // Part D: a drop this tab recovered from, sent once with the next beat.
    let drop: Record<string, unknown> | null = peekTeacherDropNote(code, mobile);
    let downSince: { at: number; hidden: boolean; offline: boolean } | null = null;
    const body = (st: 'connected' | 'reconnecting' | 'closing', d: Record<string, unknown> | null = null) =>
      JSON.stringify({ st, hidden: document.visibilityState === 'hidden', mobile, ct: Date.now(), ...(d ? { drop: d } : {}) });
    const stateNow = (): 'connected' | 'reconnecting' | null =>
      room.state === ConnectionState.Connected
        ? 'connected'
        : room.state === ConnectionState.Reconnecting || room.state === ConnectionState.SignalReconnecting
          ? 'reconnecting'
          : null;
    let gone = false;
    const send = () => {
      if (gone) return;
      const st = stateNow();
      if (!st) return;
      if (st === 'reconnecting' && !downSince) {
        downSince = { at: Date.now(), hidden: document.visibilityState === 'hidden', offline: navigator.onLine === false };
      } else if (st === 'connected' && downSince && navigator.onLine !== false) {
        drop = { kind: 'reconnect', downMs: Date.now() - downSince.at, hidden: downSince.hidden, offline: downSince.offline, net: netType(), mobile };
        downSince = null;
      }
      let d = st === 'connected' ? drop : null;
      // Each drop goes out once per tab (two mounts of this effect may hold the same note).
      const key = d ? String(d.key ?? '') : '';
      if (d && key) {
        if (sentDropKeys.has(key)) {
          drop = d = null;
        } else {
          sentDropKeys.add(key);
        }
      }
      void roomFetch(code, '/teacher-beat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body(st, d ? { ...d, key: undefined } : null),
        keepalive: true,
      })
        .then((res) => {
          if (d && res.ok && drop === d) {
            drop = null;
            clearTeacherDropNote(code);
          } else if (key && !res.ok) sentDropKeys.delete(key); // retried with the next beat
        })
        .catch(() => {
          if (key) sentDropKeys.delete(key);
        });
    };
    send();
    const iv = window.setInterval(send, TEACHER_BEAT_MS);
    // Tab closed or reloaded: "Reconnecting" now, not when LiveKit notices (~15 s+).
    const onPageHide = (e: PageTransitionEvent) => {
      if (e.persisted || gone) return;
      gone = true;
      if (!leavingNow()) noteTeacherTabClosed(code);
      try {
        navigator.sendBeacon?.(
          `/api/rooms/${encodeURIComponent(code)}/teacher-beat`,
          new Blob([body('closing')], { type: 'application/json' })
        );
      } catch {
        /* best effort: the webhook still records the leave */
      }
    };
    // The device lost internet (the media link may ride it out): still a drop
    // the admin should see, counted from the browser's offline/online events.
    const onOffline = () => {
      if (!downSince) downSince = { at: Date.now(), hidden: document.visibilityState === 'hidden', offline: true };
    };
    document.addEventListener('visibilitychange', send);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', send);
    room.on(RoomEvent.ConnectionStateChanged, send);
    return () => {
      gone = true;
      window.clearInterval(iv);
      document.removeEventListener('visibilitychange', send);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', send);
      room.off(RoomEvent.ConnectionStateChanged, send);
    };
  }, [isTeacher, room, code]);

  /** Student: is my camera on (lib/speakingRules). Sent with every heartbeat. */
  const camReportRef = useRef(false);
  useEffect(() => {
    if (isTeacher || !room) return;
    let unload = false;
    const send = () => {
      if (unload) return;
      const sid = room.localParticipant?.sid;
      if (!sid) return;
      void roomFetch(code, '/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sid, cam: camReportRef.current }),
      }).catch(() => undefined);
    };
    send();
    const period = heartbeatPeriodMs();
    const startAt = Math.floor(Math.random() * Math.min(period, HEARTBEAT_INTERVAL_MS));
    let iv = 0;
    const start = window.setTimeout(() => {
      send();
      iv = window.setInterval(send, period);
    }, startAt);
    const onVis = () => {
      if (document.visibilityState === 'visible') send();
    };
    const onUnload = () => {
      unload = true;
    };
    const onUp = () => send();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onUnload);
    room.on(RoomEvent.Connected, onUp);
    room.on(RoomEvent.Reconnected, onUp);
    return () => {
      unload = true;
      window.clearTimeout(start);
      window.clearInterval(iv);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onUnload);
      room.off(RoomEvent.Connected, onUp);
      room.off(RoomEvent.Reconnected, onUp);
    };
  }, [isTeacher, room, code]);
  // Students always join with the microphone off (Dec 1); the teacher's starts on.
  // Teacher camera starts OFF (turned on from the dock). Students keep their
  // previous default. Nothing is captured or published until camOn is true.
  // A rejoin restores the person's own last choice (lib/mediaChoice, Part G);
  // a student's mic still comes back off.
  const [startMedia] = useState(() => initialMedia(isTeacher, recallMediaChoice(code)));
  const [micOn, setMicOn] = useState(startMedia.mic);
  const [camOn, setCamOn] = useState(startMedia.cam);
  useEffect(() => {
    rememberMediaChoice(code, { mic: micOn, cam: camOn });
    clog('media', { phase: 'want', mic: micOn, cam: camOn });
  }, [code, micOn, camOn]);
  const [screenOn, setScreenOn] = useState(false);
  useEffect(() => {
    clog('media', { phase: 'want', screen: screenOn });
  }, [screenOn]);
  // Slide snapshots for students in "Audio only" (lib/slideSnapshot).
  useShareSnapshots({ room, code, active: isTeacher && screenOn });
  const [chatUnread, setChatUnread] = useState(0);
  const [localCamStream, setLocalCamStream] = useState<MediaStream | null>(null);
  // Staff meeting gallery (Dec 11 Part 6): remote tiles on screen, whose cameras are received.
  const [galleryShown, setGalleryShown] = useState<string[]>([]);
  const onGalleryShown = useCallback((ids: string[]) => {
    setGalleryShown((cur) => (cur.join(',') === ids.join(',') ? cur : ids));
  }, []);
  const [chatOpen, setChatOpen] = useState(false);
  const [hudChatOpen, setHudChatOpen] = useState(false);
  const [rosterOpen, setRosterOpen] = useState(false);
  // Roster and Chat share the right-hand side: opening one closes the other so
  // they never stack on top of each other.
  const toggleChat = useCallback(() => {
    setChatOpen((v) => !v);
    setRosterOpen(false);
  }, []);
  const toggleRoster = useCallback(() => {
    setRosterOpen((v) => !v);
    setChatOpen(false);
  }, []);
  const openRoster = useCallback(() => {
    setRosterOpen(true);
    setChatOpen(false);
  }, []);
  /** Student left fullscreen (Esc, swipe, app switch): prompt, never kick. */
  const focus = useStudentFocus(code, !isTeacher);
  const [fsHintOff, setFsHintOff] = useState(false);
  const [endAsk, setEndAsk] = useState(false);
  // Dec 1: ask the teacher when the class opens. Dec 14: once per class in
  // this tab (lib/fullscreenAsk), not again after every rejoin.
  const [fullAsk, setFullAskState] = useState(false);
  const setFullAsk = useCallback(
    (on: boolean) => {
      if (!on) rememberFullscreenAnswer(code);
      setFullAskState(on);
    },
    [code]
  );
  useEffect(() => {
    if (isTeacher && fullscreenSupported() && !isFullscreenNow() && !fullscreenAskedBefore(code)) setFullAskState(true);
  }, [isTeacher, code]);
  const [endingClass, setEndingClass] = useState(false);
  // No element fullscreen (iPhone Safari): same look, as a scroll-locked fixed page.
  usePseudoFullscreen(!isTeacher && focus.focusMode);
  const [camIssue, setCamIssue] = useState<MediaAccessIssue | null>(null);
  const [micIssue, setMicIssue] = useState<MediaAccessIssue | null>(null);
  const [camRetryTick, setCamRetryTick] = useState(0);
  const [micRetryTick, setMicRetryTick] = useState(0);
  // Dec 10 (Part 2): the teacher sees a "Mic blocked" mark for this student.
  useMicBlockedReport(code, !isTeacher, micIssue, localMicLive);
  useScreenWakeLock(true);
  const [hudNotice, setHudNotice] = useState('');
  const [hudOpen, setHudOpen] = useState(false);
  /** Teacher: students with an unanswered unmute request (Dec 3, #105). */
  const [askingIds, setAskingIds] = useState<ReadonlySet<string>>(() => new Set());
  /** Student: the teacher's open unmute request (until = when it lapses). */
  const [unmuteAsk, setUnmuteAsk] = useState<{ until: number } | null>(null);
  // Dec 6 (#116): camera requests from the camera sign on a student's tile.
  const [cameraAsk, setCameraAsk] = useState<{ until: number } | null>(null);
  const [cameraAskingIds, setCameraAskingIds] = useState<ReadonlySet<string>>(() => new Set());
  /** Bumped to focus the chat box (tile chat button, #112). */
  const [chatFocusSeq, setChatFocusSeq] = useState(0);
  // Share-control notices (pop-up blocked, no computer sound, ...) fade on their own.
  useEffect(() => {
    if (!hudNotice) return;
    const t = window.setTimeout(() => setHudNotice(''), HUD_NOTICE_MS);
    return () => window.clearTimeout(t);
  }, [hudNotice]);
  /** Share tuned for a playing video (30 fps, motion) instead of slides. Remembered in this tab. */
  const [dataSaver] = useDataSaver();
  // Student: the spotlighted classmate's camera follows data saving like the
  // teacher's camera (Share / Audio mode, or a page hidden for 20 s).
  const pageLongHidden = useHiddenFor(BACKGROUND_VIDEO_PAUSE_MS);
  const spotlightVideoOn = isTeacher || spotlightCameraWanted({ mode: dataSaver, backgroundPaused: pageLongHidden });
  // Video mode is manual and starts OFF for every share (slides by default).
  const [videoMode, setVideoModeState] = useState(false);
  const videoModeRef = useRef(videoMode);
  /** True while we intentionally change presentation stage (avoids teardown races). */
  const stageSwitchRef = useRef(false);
  /** Teacher still wants the screen shared across a LiveKit reconnect. */
  const shareWantedRef = useRef(false);
  const shareEndTimer = useRef<number | null>(null);
  const shareWindowRef = useRef<Window | null>(null);
  const shareCloseRef = useRef<(() => void) | null>(null);
  const shareHideCleanup = useRef<(() => void) | null>(null);
  const closingShareRef = useRef(false);
  const shareStartRef = useRef(false);
  const [shareMount, setShareMount] = useState<HTMLElement | null>(null);
  /** The share toolbar is not open although a share is on (failed to open, or closed). */
  const controlsMissedRef = useRef(false);
  const toolbarClosedNoticeRef = useRef<(() => void) | null>(null);
  const retryControlsRef = useRef<() => void>(() => undefined);
  const [shareWindow, setShareWindow] = useState<Window | null>(null);
  /** What the teacher is capturing ('monitor' | 'window' | 'browser' | ''). */
  const [shareSurface, setShareSurface] = useState('');
  const shareSurfaceRef = useRef('');
  /** Whole-screen share: blackout pipeline hiding the floating controls from the capture. */
  const maskRef = useRef<MaskPipeline | null>(null);
  /** The window the mask paints over (the attached PiP / pop-up). */
  const maskWindowRef = useRef<Window | null>(null);
  /** The raw capture track (the published one is the masked copy when maskRef is set). */
  const rawShareRef = useRef<MediaStreamTrack | null>(null);
  /** The capture's own tab sound (LiveKit publishes a clone); parked with the share on a rejoin. */
  const rawShareAudioRef = useRef<MediaStreamTrack | null>(null);
  /** Published screen-share audio (tab / system audio), if the teacher ticked "Share audio". */
  const screenAudioRef = useRef<{ track: LocalAudioTrack; owner: { unpublishTrack: (t: LocalAudioTrack, stop?: boolean) => Promise<unknown> } } | null>(null);
  // B1: duck the mic while the share's computer sound is loud (speaker bleed).
  useMicDuck(isTeacher, localParticipant, () => screenAudioRef.current?.track ?? null, (t) => setHudNotice(t));
  const [maskActive, setMaskActive] = useState(false);
  /** Entire-screen share on Chrome/Edge: students see a frozen picture while this tab is in front. */
  const [shareFreeze, setShareFreeze] = useState(false);
  /** Floats on the whiteboard keep clear of its tool column (left) and meeting bar (right). */
  const wbAssetUrl = useCallback((id: string) => roomApiUrl(code, `/whiteboard/asset/${id}`), [code]);
  const [maskFallback, setMaskFallback] = useState<MaskFallback>('');
  /** One-time Wayland position note. The yellow strip under the pill is not used. */
  const [positionToast, setPositionToast] = useState(false);
  useEffect(() => {
    if (maskFallback !== 'position') {
      setPositionToast(false);
      return;
    }
    let seen: string | null = null;
    try {
      seen = localStorage.getItem(SHARE_POSITION_NOTICE_KEY);
    } catch {
      seen = '1';
    }
    setPositionToast(sharePositionNoticeOpen(seen));
  }, [maskFallback]);
  /** Share controls start as the compact pill on every share. */
  const [hudCompact, setHudCompact] = useState(true);
  const { state, refresh } = useRoomState(code, 2000, room);
  const w = useWords();
  const staffMeeting = state ? !!state.staffMeeting : undefined;
  useEffect(() => {
    if (staffMeeting !== undefined) setMeetingMode(staffMeeting);
  }, [staffMeeting]);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  /**
   * Admin talk (Dec 6, #115): the pushed packet applies at once; /state
   * confirms it (and is the only source after a reconnect). A newer /state
   * answer replaces the push.
   */
  const [staffTalkPush, setStaffTalkPush] = useState<TeacherTalkView | null | undefined>(undefined);
  const staffTalkKey = state?.staffTalk === undefined ? 'none' : `${state.staffTalk?.voiceIdentity ?? ''}|${state.staffTalk?.mode ?? ''}`;
  useEffect(() => {
    setStaffTalkPush(undefined);
  }, [staffTalkKey]);
  const staffTalk = isTeacher ? (staffTalkPush !== undefined ? staffTalkPush : state?.staffTalk ?? null) : null;
  /** Student layout: one design on every device; only sizes follow the viewport. */
  const viewport = useViewport();
  /** Student-camera cap chosen from the float, shown before the next poll confirms it. */
  const [sampleCap, setSampleCap] = useState<number | null>(null);
  const capQueue = useRef(Promise.resolve());
  /**
   * Teacher video layout: on the class home the videos fill the stage (the
   * teacher + 5 students); during a share or the whiteboard they are a
   * floating window of 2 / 4 / 6 tiles (one button cycles; 2 at every start).
   * The server's student-camera cap follows (tiles − 1), so only what is on
   * screen is sent.
   */
  const [overlaySlots, setOverlaySlots] = useState<PanelSlots>(2);
  const chatStopped = state?.status === 'ENDED' || !!state?.ended;
  const chatActive = (isTeacher ? chatOpen && !screenOn : chatOpen) || hudChatOpen;
  const myParticipantId = state?.me?.id ?? null;
  const chatStudents = (state?.admitted ?? [])
    .filter((a) => a.role === 'STUDENT')
    .map((a) => ({ id: a.id, displayName: a.displayName, sid: a.sid ?? null, gradeDivision: a.gradeDivision ?? null }));
  /** Teacher chat recipient, shared by the dock panel and the share HUD; it
   * stays on the chosen student after each send (Reply / hand chip set it). */
  const [chatTo, setChatTo] = useState<'all' | string>('all');
  // Staff meeting joiner (Dec 11): 'teacher' (the presenter) or a participant id.
  const [meetingChatTo, setMeetingChatTo] = useState<string>('teacher');
  const chatThread = useChatThread({
    code,
    isTeacher,
    myParticipantId,
    onUnreadChange: setChatUnread,
    active: chatActive,
    stopped: chatStopped,
  });

  const rawStage = state?.stageMode ?? 'idle';
  // Whiteboard product surface removed — treat legacy redis value as idle.
  const stageMode: 'idle' | 'screen' = rawStage === 'screen' ? 'screen' : 'idle';
  // Teachers are never asked or forced into fullscreen (Nov 27), on any
  // device or browser; students keep their fullscreen rules (useStudentFocus).
  // Stable arrays (same contents → same identity) so the children's LiveKit
  // listeners are not torn down and re-added on every render of this view.
  const teacherKey = (state?.admitted ?? [])
    .filter((a) => a.role === 'TEACHER')
    .map((a) => a.livekitIdentity)
    .join(',');
  const studentKey = (state?.admitted ?? [])
    .filter((a) => a.role === 'STUDENT')
    .map((a) => a.livekitIdentity)
    .join(',');
  const teacherIdentities = useMemo(() => (teacherKey ? teacherKey.split(',') : []), [teacherKey]);
  const studentIdentities = useMemo(() => (studentKey ? studentKey.split(',') : []), [studentKey]);
  // Fallback: if teacher screen track(s) exist, treat as screen present even if redis idle
  const hasTeacherScreen = useHasTeacherScreen(teacherIdentities);
  const effectiveStage: 'idle' | 'screen' =
    stageMode !== 'idle' ? stageMode : hasTeacherScreen ? 'screen' : 'idle';

  useEffect(() => {
    onVisibilityChange(!!state?.me?.canPublishVideo);
  }, [state?.me?.canPublishVideo, onVisibilityChange]);

  // Student camera standby (lib/cameraStandby): close the camera device while
  // nothing needs it (not on the teacher's page / speaking / spotlighted /
  // observed, and the self-view is not on screen), after a short grace.
  const pageHiddenNow = usePageHidden();
  const camServerWants = !isTeacher && (effectiveCamWanted(state?.me) || (!state?.me && (state?.me?.canPublishVideo ?? canPublishVideo)));
  const camStreamLive = !!localCamStream?.getVideoTracks().some((t) => t.readyState === 'live');
  // The camera opened fine at least once since the student switched it on.
  const camWorkedRef = useRef(false);
  if (!camOn) camWorkedRef.current = false;
  else if (camStreamLive) camWorkedRef.current = true;
  const camNeededNow = isTeacher
    ? camOn
    : cameraDeviceNeeded({
        camOn,
        serverWantsVideo: camServerWants,
        selfPreviewShown: studentVideoMode === 'both' && !pageHiddenNow,
      }) ||
      // Open it once to confirm it works (permission, device), so standby can count it as on.
      (camOn && !camWorkedRef.current);
  const camDeviceNeeded = useTrueWithGrace(camNeededNow, CAMERA_STANDBY_GRACE_MS);
  // Student: report camera on/off so the teacher can only unmute students
  // whose camera is on, and the server mutes a student whose camera goes off.
  // A camera in standby counts as on (it reopens the moment it is needed).
  const camLive =
    !isTeacher &&
    cameraReportedOn({ camOn, live: camStreamLive, standby: !camDeviceNeeded, workedBefore: camWorkedRef.current });
  useEffect(() => {
    camReportRef.current = camLive;
    if (isTeacher || !room) return;
    const report = () =>
      void roomFetch(code, '/camera', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: camLive }),
      }).catch(() => undefined);
    report();
    room.on(RoomEvent.Reconnected, report);
    return () => {
      room.off(RoomEvent.Reconnected, report);
    };
  }, [camLive, isTeacher, room, code]);
  const effectiveCanPublish = state?.me?.canPublishVideo ?? canPublishVideo;
  // Locked unless the teacher allowed it or the class mic rule does (Dec 1).
  const effectiveMuted = state?.me ? !(state.me.micAllowed ?? !state.me.mutedByTeacher) : mutedByTeacher;
  // Students are force-muted while the teacher is not connected (enforced by
  // the SFU grant via the LiveKit webhook; this mirrors it in the UI).
  const teacherLive = useTeacherLive(teacherIdentities);
  // The staff meeting co-presenter keeps their mic (the server grant does too).
  const micLockedNoTeacher = !isTeacher && !state?.me?.coPresenter && teacherLive === false;
  const visibles = state?.visibleIdentities ?? visibleIdentities;
  const liveRoster = useMemo(() => {
    if (!state) return null;
    const ids = new Set<string>();
    for (const p of state.admitted ?? []) {
      if (p.role === 'STUDENT' && p.livekitIdentity) ids.add(p.livekitIdentity);
    }
    return ids;
  }, [state]);
  const shownVisibles = useMemo(
    () => selectTeacherVideos(visibles, { dropped: droppedStudents, now: Date.now(), liveRoster }),
    [visibles, droppedStudents, liveRoster]
  );
  const hiddenVideoList = useMemo(() => {
    const opts = { dropped: droppedStudents, now: Date.now(), liveRoster };
    const ids: string[] = [];
    const seen = new Set<string>();
    const consider = (id: string) => {
      if (!id || seen.has(id) || !videoHidden(id, opts)) return;
      seen.add(id);
      ids.push(id);
    };
    for (const id of droppedStudents.keys()) consider(id);
    for (const id of visibles) consider(id);
    for (const sp of state?.spotlights ?? []) consider(sp.identity);
    return ids;
  }, [droppedStudents, liveRoster, visibles, state?.spotlights]);

  useEffect(() => {
    if (effectiveMuted) setMicOn(false);
  }, [effectiveMuted]);

  // Student: the server switched the microphone off ("Mute" / "Mute all"
  // under a self-unmute mic rule, Dec 1): show it off so the next tap unmutes.
  useEffect(() => {
    if (isTeacher || !localParticipant) return;
    const onMuted = (pub: TrackPublication) => {
      if (pub.source === Track.Source.Microphone) setMicOn(false);
    };
    localParticipant.on(ParticipantEvent.TrackMuted, onMuted);
    return () => {
      localParticipant.off(ParticipantEvent.TrackMuted, onMuted);
    };
  }, [isTeacher, localParticipant]);

  // First tap/key press (and returning to the tab on iOS Safari) starts/resumes
  // the voice audio context cleanly without dropping the LiveKit room.
  useEffect(() => {
    const prime = () => primeVoiceAudio(isTeacher);
    const onVisible = () => {
      if (document.visibilityState === 'visible') prime();
    };
    const opts = { capture: true, passive: true } as const;
    document.addEventListener('pointerdown', prime, opts);
    document.addEventListener('keydown', prime, opts);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', prime);
    return () => {
      document.removeEventListener('pointerdown', prime, opts);
      document.removeEventListener('keydown', prime, opts);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', prime);
    };
  }, [isTeacher]);

  // Teacher away → mic off. It stays off when the teacher returns: the student
  // unmutes themselves (never auto-unmute the class).
  useEffect(() => {
    if (micLockedNoTeacher) setMicOn(false);
  }, [micLockedNoTeacher]);

  // Student: taken over by another device, or removed by the teacher.
  useEffect(() => {
    if (isTeacher) return;
    const r = finishFromState(state);
    if (r && r !== 'ended') onFinished(r);
  }, [isTeacher, state, onFinished]);

  // Teacher: toast when a student's newer device takes over their seat.
  const takeoverSeen = useRef(Date.now());
  const [takeoverToast, setTakeoverToast] = useState<string | null>(null);
  useEffect(() => {
    if (!isTeacher) return;
    const fresh = freshTakeovers(state?.takeovers, takeoverSeen.current);
    if (!fresh.length) return;
    takeoverSeen.current = Math.max(...fresh.map((t) => t.at));
    setTakeoverToast(takeoverToastText(fresh[fresh.length - 1]!));
  }, [isTeacher, state?.takeovers]);
  useEffect(() => {
    if (!takeoverToast) return;
    const t = window.setTimeout(() => setTakeoverToast(null), 8000);
    return () => window.clearTimeout(t);
  }, [takeoverToast]);

  // The ENDED reply may carry no class details, so keep the last one seen.
  const classSessionIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (state?.classInfo?.classSessionId) classSessionIdRef.current = state.classInfo.classSessionId;
  }, [state?.classInfo?.classSessionId]);
  useEffect(() => {
    if (state?.status === 'ENDED' || state?.ended) {
      noteClassEnded(code);
      try {
        room?.disconnect();
      } catch {
        /* ignore */
      }
      onClassEnded(state?.classInfo?.classSessionId ?? classSessionIdRef.current, state?.endedBy);
    }
  }, [state?.status, state?.ended, state?.classInfo?.classSessionId, state?.endedBy, room, onClassEnded, code]);


  /** Cameras on demand: tell the server whether the student-video panel is shown. */
  const panelReported = useRef<boolean | null>(null);
  const reportVideoPanel = useCallback(
    (open: boolean) => {
      if (!isTeacher || panelReported.current === open) return;
      panelReported.current = open;
      void roomFetch(code, '/video-panel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ open }),
      }).catch(() => {
        panelReported.current = null;
      });
    },
    [code, isTeacher]
  );

  const postStage = useCallback(
    async (mode: 'idle' | 'screen') => {
      if (!isTeacher) return;
      try {
        await roomFetch(code, '/stage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode }),
        });
        refresh();
      } catch (e) {
        console.warn('stage', e);
      }
    },
    [code, isTeacher, refresh]
  );

  // —— Staff meeting co-presenter (Dec 11 Part 5, rules in lib/coPresenter) ——
  const isCo = !isTeacher && !!state?.staffMeeting && !!state?.me?.coPresenter;
  const coShare = useCoPresenterShare();
  const [coSharing, setCoSharing] = useState(false);
  const [coNotice, setCoNotice] = useState('');
  useEffect(() => {
    if (!coNotice) return;
    const t = window.setTimeout(() => setCoNotice(''), HUD_NOTICE_MS);
    return () => window.clearTimeout(t);
  }, [coNotice]);

  /** Presenter: pick, change or take back the co-presenter; co-presenter: pass it on or step down. */
  async function chooseCoPresenter(participantId: string | null) {
    const res = await roomFetch(code, '/co-presenter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    const who = (state?.admitted ?? []).find((p) => p.id === participantId)?.displayName;
    const msg = !res?.ok
      ? (data as { error?: string }).error || 'Could not change the co-presenter. Please retry.'
      : participantId
        ? `${who || 'They'} ${isCo ? 'is co-presenter now. You are not co-presenter any more.' : 'is the co-presenter now.'}`
        : isCo
          ? 'You stepped down as co-presenter.'
          : 'No co-presenter now.';
    if (isTeacher) setHudNotice(msg);
    else setCoNotice(msg);
    refresh();
  }

  /** Presenter: stop the co-presenter's screen share. */
  async function stopCoPresenterShare() {
    const res = await roomFetch(code, '/co-presenter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stopShare: true }),
    }).catch(() => null);
    setHudNotice(res?.ok ? 'Their share is stopped.' : 'Could not stop their share. Please retry.');
  }

  const postCoStage = useCallback(
    (mode: 'idle' | 'screen') =>
      roomFetch(code, '/stage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      })
        .then(() => refresh())
        .catch(() => undefined),
    [code, refresh]
  );

  const stopCoShare = useCallback(async () => {
    if (!localParticipant) return;
    for (const src of [Track.Source.ScreenShare, Track.Source.ScreenShareAudio]) {
      const pub = localParticipant.getTrackPublication(src);
      if (pub?.track) await localParticipant.unpublishTrack(pub.track, true).catch(() => undefined);
    }
    setCoSharing(false);
    void postCoStage('idle');
  }, [localParticipant, postCoStage]);

  /** Co-presenter share: one at a time, so not while the presenter shares. */
  const toggleCoShare = useCallback(async () => {
    if (!localParticipant || !isCo) return;
    if (coSharing) return stopCoShare();
    if (hasPresenterOwnShare(room)) {
      setCoNotice('The presenter is sharing. One share at a time: ask them to stop first.');
      return;
    }
    if (!canShareScreen()) {
      setCoNotice('Screen sharing is not available in this browser.');
      return;
    }
    let stream: MediaStream;
    try {
      stream = await captureScreen(false);
    } catch (e) {
      setCoNotice(screenShareErrorMessage(e));
      return;
    }
    const vt = stream.getVideoTracks()[0];
    if (!vt) return;
    const profile = shareProfile(false);
    try {
      vt.contentHint = profile.contentHint;
    } catch {
      /* ignore */
    }
    const video = new LocalVideoTrack(vt, undefined, false);
    try {
      await localParticipant.publishTrack(video, {
        name: 'screen',
        source: Track.Source.ScreenShare,
        simulcast: false,
        screenShareEncoding: profile.top,
        degradationPreference: profile.degradationPreference as RTCDegradationPreference,
      });
      const at = stream.getAudioTracks()[0];
      if (at) {
        await localParticipant
          .publishTrack(new LocalAudioTrack(at, undefined, false), {
            name: 'screen-audio',
            source: Track.Source.ScreenShareAudio,
            // Same as the teacher's share sound (Dec 14): music quality, no DTX
            // gaps, RED against packet loss. Before, it went out as speech.
            audioPreset: AudioPresets.music,
            dtx: false,
            red: true,
          })
          .catch(() => undefined);
      }
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      setCoNotice(screenShareErrorMessage(e));
      return;
    }
    // The browser's own "Stop sharing" bar.
    vt.addEventListener('ended', () => void stopCoShare(), { once: true });
    setCoSharing(true);
    void postCoStage('screen');
  }, [localParticipant, isCo, coSharing, stopCoShare, room, postCoStage]);

  // The role ended (passed on, taken back) or the presenter stopped the share
  // at the server (a server mute): stop the local share too.
  useEffect(() => {
    if (coSharing && !isCo) void stopCoShare();
  }, [coSharing, isCo, stopCoShare]);
  useEffect(() => {
    if (!localParticipant || !coSharing) return;
    const onMuted = (pub: TrackPublication) => {
      if (pub.source === Track.Source.ScreenShare) {
        void stopCoShare();
        setCoNotice('The presenter stopped your share.');
      }
    };
    localParticipant.on(ParticipantEvent.TrackMuted, onMuted);
    return () => {
      localParticipant.off(ParticipantEvent.TrackMuted, onMuted);
    };
  }, [localParticipant, coSharing, stopCoShare]);

  // NOTE: `chromeVisible` / `bumpChrome` were removed. The state was only ever
  // ever set to `true` (the auto-hide timer that would have cleared it was
  // dropped), so the opacity branch below was unreachable and the "tap to show
  // controls" behaviour never fired. Controls are always visible on the
  // student stage, which is the intended behaviour.

  // While connected to the LiveKit room, idle logout is suspended (H-2): a
  // teacher presenting elsewhere or a student who is only watching must not
  // be signed out mid-class.
  useEffect(() => {
    if (!room) return;
    const update = () => {
      const st = room.state;
      setLiveSession(
        st === ConnectionState.Connected ||
          st === ConnectionState.Reconnecting ||
          st === ConnectionState.SignalReconnecting
      );
    };
    update();
    room.on(RoomEvent.ConnectionStateChanged, update);
    return () => {
      room.off(RoomEvent.ConnectionStateChanged, update);
      setLiveSession(false);
    };
  }, [room]);

  /**
   * Screen share ended (button, browser "Stop sharing" bar, or track teardown):
   * close the HUD. Never touches the
   * LiveKit connection, so students simply fall back to their waiting stage.
   */
  const endShareSession = useCallback(() => {
    shareWantedRef.current = false;
    // Dec 1: back to the class tab (meeting controls) when the share stops.
    // A click in the share window gives this tab the user activation Chrome
    // needs to bring it forward; without one the browser may ignore it.
    try {
      window.focus();
    } catch {
      /* not allowed here */
    }
    if (shareEndTimer.current) {
      window.clearTimeout(shareEndTimer.current);
      shareEndTimer.current = null;
    }
    closingShareRef.current = true;
    shareHideCleanup.current?.();
    shareHideCleanup.current = null;
    const close = shareCloseRef.current;
    shareCloseRef.current = null;
    shareWindowRef.current = null;
    try {
      close?.();
    } catch {
      /* ignore */
    }
    closingShareRef.current = false;
    setShareWindow(null);
    setShareMount(null);
    setScreenOn(false);
    setHudOpen(false);
    setHudNotice('');
    shareSurfaceRef.current = '';
    setShareSurface('');
    maskWindowRef.current = null;
    closeAllSideWindows();
    maskRef.current?.stop();
    maskRef.current = null;
    try {
      rawShareRef.current?.stop();
    } catch {
      /* ignore */
    }
    rawShareRef.current = null;
    try {
      rawShareAudioRef.current?.stop();
    } catch {
      /* ignore */
    }
    rawShareAudioRef.current = null;
    const screenAudio = screenAudioRef.current;
    screenAudioRef.current = null;
    if (screenAudio) {
      void screenAudio.owner.unpublishTrack(screenAudio.track, true).catch(() => undefined);
      safeStop(screenAudio.track);
    }
    setMaskActive(false);
    setShareFreeze(false);
    setMaskFallback('');
  }, []);

  const attachShareSurface = useCallback((surface: ShareControlSurface | null) => {
    shareHideCleanup.current?.();
    shareHideCleanup.current = null;
    const prevClose = shareCloseRef.current;
    const prevWin = shareWindowRef.current;
    shareCloseRef.current = null;
    shareWindowRef.current = null;
    if (prevClose && prevWin && (!surface || prevWin !== surface.window)) {
      closingShareRef.current = true;
      try {
        prevClose();
      } catch {
        /* ignore */
      }
      closingShareRef.current = false;
    }
    maskWindowRef.current = surface && !surface.window.closed ? surface.window : null;
    if (!surface || surface.window.closed) {
      setShareWindow(null);
      setShareMount(null);
      setHudOpen(false);
      return;
    }
    shareWindowRef.current = surface.window;
    shareCloseRef.current = surface.close;
    const onHide = () => {
      // The teacher closed the controls. The share keeps going; the page
      // offers a button to open the window again. Do not dock the bar back.
      if (closingShareRef.current) return;
      maskWindowRef.current = null;
      shareWindowRef.current = null;
      shareCloseRef.current = null;
      setShareWindow(null);
      setShareMount(null);
      setHudOpen(false);
      // Closed during a share (Dec 3, #102/#103): it comes back on the next
      // click here or when the teacher switches away; a notification and an
      // in-page note say so.
      if (shareWantedRef.current) {
        controlsMissedRef.current = true;
        toolbarClosedNoticeRef.current?.();
        toolbarClosedNoticeRef.current = showToolbarClosedNotice(() => {
          // Reopen now only if Chrome counts the click as a gesture; otherwise
          // the armed fallback (next click here / switching away) reopens it.
          const ua = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
          if (ua?.isActive) retryControlsRef.current();
        });
        setHudNotice(TOOLBAR_CLOSED_INPAGE);
      }
    };
    surface.window.addEventListener('pagehide', onHide);
    // Clicks and keys in the pop-out / PiP count as activity for idle logout.
    const stopForwarding = forwardActivityFrom(surface.window);
    shareHideCleanup.current = () => {
      stopForwarding();
      try {
        surface.window.removeEventListener('pagehide', onHide);
      } catch {
        /* ignore */
      }
    };
    setShareWindow(surface.window);
    setShareMount(surface.mount);
    setHudOpen(true);
  }, []);

  // The browser's own "Stop sharing" bar ends the capture. A reconnect only
  // unpublishes the same live track and publishes it again — that must not
  // close the controls or tell students the screen is gone.
  useEffect(() => {
    if (!isTeacher || !localParticipant || !room) return;
    let cancelled = false;

    // Not connected = reconnecting, or disconnected with a rejoin to come
    // (Dec 14): the capture may still be live and is parked for the new Room.
    const roomBusy = () => room.state !== ConnectionState.Connected;
    const captureLive = () => rawShareRef.current?.readyState === 'live';

    const confirmShareEnded = () => {
      if (shareEndTimer.current) window.clearTimeout(shareEndTimer.current);
      shareEndTimer.current = window.setTimeout(() => {
        shareEndTimer.current = null;
        if (cancelled || stageSwitchRef.current || !shareWantedRef.current) return;
        const pub = localParticipant.getTrackPublication(Track.Source.ScreenShare);
        if (screenCaptureLive(pub) || (roomBusy() && captureLive())) {
          if (roomBusy() || !pub) confirmShareEnded();
          return;
        }
        endShareSession();
        void postStage('idle');
      }, 2000);
    };

    const onUnpublished = (pub: LocalTrackPublication) => {
      if (pub?.source !== Track.Source.ScreenShare) return;
      if (stageSwitchRef.current) return;
      if (screenCaptureLive(pub) || (roomBusy() && captureLive())) {
        confirmShareEnded();
        return;
      }
      endShareSession();
      void postStage('idle');
    };

    const onReconnected = () => {
      if (!shareWantedRef.current) return;
      const pub = localParticipant.getTrackPublication(Track.Source.ScreenShare);
      if (!screenCaptureLive(pub)) return;
      if (shareEndTimer.current) {
        window.clearTimeout(shareEndTimer.current);
        shareEndTimer.current = null;
      }
      setScreenOn(true);
      const win = shareWindowRef.current;
      if (win && !win.closed) setHudOpen(true);
      void postStage('screen');
    };

    localParticipant.on(RoomEvent.LocalTrackUnpublished, onUnpublished);
    room.on(RoomEvent.Reconnected, onReconnected);
    return () => {
      cancelled = true;
      if (shareEndTimer.current) window.clearTimeout(shareEndTimer.current);
      localParticipant.off(RoomEvent.LocalTrackUnpublished, onUnpublished);
      room.off(RoomEvent.Reconnected, onReconnected);
    };
  }, [isTeacher, localParticipant, room, postStage, endShareSession]);

  // A teacher who dropped off mid-share (lost internet, closed the tab) could
  // not tell the server the share ended, so Redis still says stage=screen and
  // students sit on "Waiting for teacher screen…" after the teacher reloads.
  // On the first room-state snapshot of a fresh teacher session, clear that
  // stale stage unless this tab is already sharing.
  const staleStageChecked = useRef(false);
  useEffect(() => {
    if (!isTeacher || !state || staleStageChecked.current) return;
    staleStageChecked.current = true;
    if (state.stageMode !== 'screen') return;
    if (screenOn || shareStartRef.current || shareWantedRef.current) return;
    const pub = localParticipant?.getTrackPublication(Track.Source.ScreenShare);
    if (screenCaptureLive(pub)) return;
    void postStage('idle');
  }, [isTeacher, state, screenOn, localParticipant, postStage]);

  useEffect(() => {
    // LiveKit disconnects on the page "freeze" event even when
    // disconnectOnPageLeave is off. A backgrounded or minimized window must
    // keep the class. Closing the tab still drops the socket.
    const keepAlive = (ev: Event) => {
      ev.stopImmediatePropagation();
    };
    window.addEventListener('freeze', keepAlive, true);
    return () => window.removeEventListener('freeze', keepAlive, true);
  }, []);

  useEffect(() => {
    return () => {
      closingShareRef.current = true;
      shareHideCleanup.current?.();
      try {
        shareCloseRef.current?.();
      } catch {
        /* ignore */
      }
      // A rejoin is unmounting this view with the share still on: keep the
      // capture for the next mount (lib/sharePark). Leaving or ending the
      // class stops it as before.
      const raw = rawShareRef.current;
      if (isTeacher && shareWantedRef.current && raw?.readyState === 'live' && !leavingNow()) {
        shareWantedRef.current = false; // this mount's 'ended' listener stands down
        closeAllSideWindows();
        // The mask reads its own clone of the capture: stopping it leaves the capture running.
        maskRef.current?.stop();
        maskRef.current = null;
        rawShareRef.current = null;
        const audio = rawShareAudioRef.current;
        rawShareAudioRef.current = null;
        parkShareForRejoin({ video: raw, audio, surface: shareSurfaceRef.current, videoMode: videoModeRef.current });
        clog('media', { phase: 'park', dev: 'screen' });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Re-open the controls window. Must run in the click, before any await. */
  const reopenShareControls = useCallback(() => {
    // Entire-screen capture: only when the blackout mask is running, otherwise
    // the window would be recorded.
    const floatingOk = () =>
      shareControlsPlacement(shareSurfaceRef.current) === 'floating' || !!maskRef.current;
    if (!floatingOk()) {
      setHudNotice(MONITOR_SHARE_HINT);
      return;
    }
    setHudCompact(true);
    const pending = beginShareControls();
    void pending.then((surface) => {
      if (!shareWantedRef.current || !floatingOk()) {
        surface?.close();
        return;
      }
      if (!surface) {
        setHudNotice(
          'The browser blocked the share controls window. Allow pop-ups for this site, or use the controls in this tab.'
        );
        return;
      }
      attachShareSurface(surface);
      setHudNotice('');
    });
  }, [attachShareSurface]);

  // The always-on-top toolbar could not open when the share started (Dec 3,
  // #97). Open it on the teacher's next click in this tab, or when Chrome
  // offers automatic picture-in-picture as they switch away. Not after the
  // teacher closed it themselves.
  useEffect(() => {
    if (shareMount || !screenOn) {
      controlsMissedRef.current = false;
      toolbarClosedNoticeRef.current?.();
      toolbarClosedNoticeRef.current = null;
    }
    if (!isTeacher || !screenOn || shareMount || !controlsMissedRef.current) return;
    if (shareControlsPlacement(shareSurface) === 'inline' && !maskActive) return;
    let done = false;
    const retry = () => {
      if (done || !shareWantedRef.current) return;
      done = true;
      reopenShareControls();
    };
    retryControlsRef.current = retry;
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Element | null;
      // Leave the teacher's own clicks on controls alone (Stop, Pop out...).
      if (t && typeof t.closest === 'function' && t.closest('button, a, input, textarea, select')) return;
      retry();
    };
    document.addEventListener('pointerdown', onPointer, true);
    const session = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    let handlerSet = false;
    try {
      session?.setActionHandler('enterpictureinpicture' as MediaSessionAction, retry);
      handlerSet = true;
    } catch {
      /* not supported */
    }
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      if (handlerSet) {
        try {
          session?.setActionHandler('enterpictureinpicture' as MediaSessionAction, null);
        } catch {
          /* ignore */
        }
      }
    };
  }, [isTeacher, screenOn, shareMount, shareSurface, maskActive, reopenShareControls]);

  // Chrome's "Share this instead" (surfaceSwitching) can move a running share
  // from a window/tab to the entire screen. Watch the live track: once it
  // reports 'monitor', close the floating window (it would now be captured)
  // and fall back to the in-page controls.
  useEffect(() => {
    if (!isTeacher || !screenOn || !localParticipant) return;
    const check = () => {
      const pub = localParticipant.getTrackPublication(Track.Source.ScreenShare);
      // The published track is the masked copy (no displaySurface) when masking.
      const kind = displaySurfaceOf(rawShareRef.current ?? pub?.track?.mediaStreamTrack);
      if (!kind || kind === shareSurfaceRef.current) return;
      shareSurfaceRef.current = kind;
      setShareSurface(kind);
      // Switched to the entire screen without a mask running: close the window.
      if (shareControlsPlacement(kind) === 'inline' && !maskRef.current) {
        // Side windows are ordinary windows: an unmasked entire-screen capture records them.
        closeAllSideWindows();
      }
      if (shareControlsPlacement(kind) === 'inline' && shareWindowRef.current && !maskRef.current) {
        attachShareSurface(null);
        setMaskFallback('unsupported');
      }
    };
    check();
    const iv = window.setInterval(check, 1500);
    return () => window.clearInterval(iv);
  }, [isTeacher, screenOn, localParticipant, attachShareSurface]);

  /**
   * Switch a running share between slides and video mode without
   * republishing: capture frame rate, content hint, degradation preference and
   * the per-layer bitrate / frame-rate caps (lib/videoQuality shareProfile).
   */
  const applyShareProfile = useCallback(
    async (on: boolean) => {
      if (!localParticipant) return;
      const profile = shareProfile(on);
      const lt = localParticipant.getTrackPublication(Track.Source.ScreenShare)?.track as LocalVideoTrack | undefined;
      const raw = rawShareRef.current;
      if (raw && raw.readyState === 'live') {
        try {
          await raw.applyConstraints({
            ...raw.getConstraints(),
            frameRate: profile.capture.frameRate,
            ...(profile.capture.width ? { width: profile.capture.width } : {}),
            ...(profile.capture.height ? { height: profile.capture.height } : {}),
          });
        } catch (e) {
          console.warn('share frame rate', e);
        }
      }
      for (const t of [raw, lt?.mediaStreamTrack]) {
        try {
          if (t) t.contentHint = profile.contentHint;
        } catch {
          /* ignore */
        }
      }
      if (!lt) return;
      try {
        await lt.setDegradationPreference(profile.degradationPreference as RTCDegradationPreference);
      } catch {
        /* ignore */
      }
      const sender = lt.sender;
      if (!sender) return;
      try {
        const params = sender.getParameters();
        if (!params.encodings?.length) return;
        params.encodings = shareEncodingsFor(params.encodings, on);
        await sender.setParameters(params);
      } catch (e) {
        console.warn('share encodings', e);
      }
    },
    [localParticipant]
  );

  const setVideoMode = useCallback(
    (on: boolean) => {
      videoModeRef.current = on;
      setVideoModeState(on);
      void applyShareProfile(on);
    },
    [applyShareProfile]
  );

  /**
   * Share ↔ whiteboard swap without a republish (load test: unpublishing the
   * share in front of ~2,000 subscribers renegotiated every subscriber at once
   * and set off a reconnect storm). Opening the board MUTES the screen
   * publication and keeps the capture; going back to the share unmutes it. Only
   * a mute flag travels to subscribers, no SDP renegotiation, and the LiveKit
   * connection is never touched. A parked share is released (really
   * unpublished) when the board closes some other way, when the capture ends,
   * or after PARK_MAX_MS.
   */
  const parkedShareRef = useRef<{ timer: number } | null>(null);
  const releaseParkedShare = useCallback(async () => {
    const p = parkedShareRef.current;
    if (!p) return;
    parkedShareRef.current = null;
    window.clearTimeout(p.timer);
    if (!localParticipant) return;
    stageSwitchRef.current = true;
    try {
      await enqueueLocalPublish(async () => {
        try {
          await localParticipant.setScreenShareEnabled(false);
        } catch {
          /* ignore */
        }
      });
    } finally {
      stageSwitchRef.current = false;
    }
    endShareSession();
  }, [localParticipant, endShareSession]);

  /** true = the share is parked (muted, still published); false = caller must unpublish. */
  const parkShare = useCallback(async (): Promise<boolean> => {
    if (!localParticipant || maskRef.current || parkedShareRef.current) return false;
    const pub = localParticipant.getTrackPublication(Track.Source.ScreenShare);
    if (!pub?.track || !screenCaptureLive(pub)) return false;
    stageSwitchRef.current = true;
    try {
      await pub.mute();
      await screenAudioRef.current?.track.mute().catch(() => undefined);
    } catch {
      return false;
    } finally {
      stageSwitchRef.current = false;
    }
    shareWantedRef.current = false;
    attachShareSurface(null);
    closeAllSideWindows();
    setScreenOn(false);
    setHudOpen(false);
    parkedShareRef.current = { timer: window.setTimeout(() => void releaseParkedShare(), PARK_MAX_MS) };
    const media = pub.track.mediaStreamTrack;
    media?.addEventListener('ended', () => void releaseParkedShare(), { once: true });
    void postStage('idle');
    return true;
  }, [localParticipant, attachShareSurface, releaseParkedShare, postStage]);

  /**
   * Called synchronously from the share click: true = the parked share is
   * coming back (no getDisplayMedia). The controls window opens in the same
   * turn so the user gesture is not spent.
   */
  const resumeParkedShare = useCallback((): boolean => {
    const p = parkedShareRef.current;
    if (!p || !localParticipant) return false;
    const pub = localParticipant.getTrackPublication(Track.Source.ScreenShare);
    if (!pub?.track || !screenCaptureLive(pub)) {
      void releaseParkedShare();
      return false;
    }
    parkedShareRef.current = null;
    window.clearTimeout(p.timer);
    const controlsPromise = beginShareControls();
    void (async () => {
      try {
        await pub.unmute();
        await screenAudioRef.current?.track.unmute().catch(() => undefined);
      } catch (e) {
        console.warn('resume share', e);
      }
      shareWantedRef.current = true;
      setScreenOn(true);
      setChatOpen(false);
      setRosterOpen(false);
      const controls = await controlsPromise.catch(() => null);
      attachShareSurface(controls);
      await postStage('screen');
    })();
    return true;
  }, [localParticipant, releaseParkedShare, attachShareSurface, postStage]);

  /**
   * Publish a capture (and its tab sound) on this Room. LiveKit gets clones,
   * never the capture itself, so the old Room's teardown in a rejoin cannot
   * end the share (lib/sharePark, Dec 14). Throws when the video cannot be
   * published; the sound is best effort.
   */
  const publishScreenTracks = useCallback(
    async (media: MediaStreamTrack, mask: MaskPipeline | null, shareAudio: MediaStreamTrack | null) => {
      if (!localParticipant) throw new Error('not connected');
      const published = new LocalVideoTrack(mask ? mask.track : media.clone(), undefined, true);
      const { width: capW, height: capH } = media.getSettings();
      const simulcast = screenShare().simulcast && screenShareSimulcastFor(capW, capH);
      // Slides: text must stay sharp, so under CPU/bandwidth pressure drop
      // frames, not pixels. Video mode: the reverse (smooth 30 fps).
      const profile = shareProfile(videoModeRef.current);
      try {
        published.mediaStreamTrack.contentHint = profile.contentHint;
      } catch {
        /* ignore */
      }
      // VP9 L2T3_KEY + VP8 backup (Chromium); VP8 simulcast elsewhere. See SHARE_CODEC.
      const vp9 = shareUsesVp9(navigator.userAgent || '');
      const shareOpts = (layered: boolean, useVp9 = vp9) => ({
        name: 'screen',
        source: Track.Source.ScreenShare,
        ...(useVp9
          ? {
              videoCodec: SHARE_CODEC.codec,
              scalabilityMode: SHARE_CODEC.scalabilityMode,
              backupCodec: { codec: SHARE_CODEC.backupCodec },
            }
          : {}),
        simulcast: layered || useVp9,
        screenShareEncoding: profile.top,
        degradationPreference: profile.degradationPreference as RTCDegradationPreference,
        screenShareSimulcastLayers: layered
          ? screenShare().layers.map(
              (l) => new VideoPreset(l.width, l.height, profile.low.maxBitrate, profile.low.maxFramerate)
            )
          : undefined,
      });
      await enqueueLocalPublish(async () => {
        try {
          await localParticipant.publishTrack(published, shareOpts(simulcast));
        } catch (err) {
          // Fail safe: a browser/SFU that rejects the layered publish still
          // gets the plain single-layer share (the pre-simulcast behaviour).
          if ((!simulcast && !vp9) || media.readyState !== 'live') throw err;
          console.warn('screen share simulcast failed; publishing a single layer', err);
          await localParticipant.unpublishTrack(published, false).catch(() => undefined);
          // Plain single-layer VP8: the most compatible publish.
          await localParticipant.publishTrack(published, shareOpts(false, false));
        }
      }).catch((err) => {
        // Not published: the clone must not keep the capture running.
        if (!mask) safeStop(published);
        throw err;
      });

      // Screen audio rides as its own track (source screen_share_audio). Students
      // subscribe to every teacher track and RoomAudioRenderer plays it; their
      // own-mic rules are untouched. A failure here never stops the video share.
      if (shareAudio && shareAudio.readyState === 'live') {
        const audioTrack = new LocalAudioTrack(shareAudio.clone(), undefined, true);
        try {
          await enqueueLocalPublish(async () => {
            await localParticipant.publishTrack(audioTrack, {
              name: 'screen_audio',
              source: Track.Source.ScreenShareAudio,
              // Music / video sound: no DTX gaps, higher bitrate than speech.
              // RED (each packet carries the previous frame too) since Dec 14:
              // on the Dec 13 live test, shared tab sound broke up on a lossy
              // uplink while the teacher's voice (RED on) stayed clean.
              audioPreset: AudioPresets.music,
              dtx: false,
              red: true,
            });
          });
          if (shareWantedRef.current) {
            screenAudioRef.current = { track: audioTrack, owner: localParticipant };
          } else {
            await localParticipant.unpublishTrack(audioTrack, true).catch(() => undefined);
          }
        } catch (err) {
          console.warn('screen share audio', err);
          safeStop(audioTrack);
        }
      }
    },
    [localParticipant]
  );

  /**
   * The click fires getDisplayMedia and the controls window in the same turn,
   * before any await. Awaiting either one first spends the user gesture, and
   * the other call is rejected.
   */
  const toggleScreen = useCallback(async () => {
    if (!localParticipant || !isTeacher) return;
    if (screenOn) {
      shareWantedRef.current = false;
      stageSwitchRef.current = true;
      try {
        await enqueueLocalPublish(async () => {
          try {
            await localParticipant.setScreenShareEnabled(false);
          } catch {
            /* ignore */
          }
        });
      } finally {
        stageSwitchRef.current = false;
      }
      endShareSession();
      await postStage('idle');
      return;
    }

    if (shareStartRef.current) return;
    if (resumeParkedShare()) return;

    if (!canShareScreen()) {
      setHudNotice(screenShareErrorMessage(null));
      return;
    }
    // Dec 6 (#113): the share toolbar must stay on top of the shared tab or
    // window. Only Document Picture-in-Picture (Chrome, Edge) does that; other
    // browsers cannot share a tab, window or screen here (whiteboard still works).
    if (!supportsDocumentPip()) {
      setHudNotice(SHARE_NEEDS_PIP);
      return;
    }

    shareStartRef.current = true;
    watchShareFocus();
    shareLog('click');
    // Default (Dec 14 trial): the picker first, then the toolbar window, so the
    // class tab still has focus when Chrome decides to bring the shared tab
    // forward (lib/shareDebug shareOrderAfter). The toolbar still needs this
    // click's activation (~5 s in Chrome); when the teacher took longer in the
    // picker it is not requested (it would be refused) and opens on the next
    // click in this tab or on Chrome's automatic picture-in-picture
    // (controlsMissedRef). ?shareOrder=before restores the old order.
    const after = shareOrderAfter();
    if (!after) shareLog('requesting toolbar (before the picker)');
    const firstControls = after ? null : beginShareControls();
    const streamPromise = captureScreen(videoModeRef.current);
    const controlsPromise =
      firstControls ??
      streamPromise.then(() => {
        const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
        if (activation && !activation.isActive) {
          shareLog('toolbar deferred: the click activation expired in the picker');
          return null;
        }
        shareLog('opening toolbar after the picker');
        return beginShareControls();
      });
    void controlsPromise.then((c) => shareLog(c ? `toolbar opened (${c.kind})` : 'toolbar NOT opened'), () => shareLog('toolbar failed'));

    let stream: MediaStream;
    try {
      stream = await streamPromise;
    } catch (e) {
      shareStartRef.current = false;
      const controls = await controlsPromise.catch(() => null);
      controls?.close();
      console.warn('screen share', e);
      clog('media', { phase: 'fail', dev: 'screen', step: 'publish', err: errorName(e) });
      setScreenOn(false);
      setHudNotice(screenShareErrorMessage(e));
      return;
    }

    const media = stream.getVideoTracks()[0];
    // Keep the first audio track (tab / system audio); drop any extras.
    const firstAudio = stream.getAudioTracks().find((t) => t.readyState === 'live') ?? null;
    // Echo guard (lib/audioPolicy): whole-screen system audio would include
    // this tab's playback of students' voices unless the browser excludes it.
    const audioSurface = String((media?.getSettings?.() as { displaySurface?: string } | undefined)?.displaySurface ?? '');
    const shareAudio =
      firstAudio && keepShareAudio(audioSurface, firstAudio.getSettings?.() as { restrictOwnAudio?: boolean }) ? firstAudio : null;
    if (firstAudio && !shareAudio) {
      setHudNotice('Computer sound was not sent: this browser cannot keep students\' voices out of a whole-screen share. Share a browser tab to send its sound.');
    }
    const dropShareAudio = () =>
      stream.getAudioTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          /* ignore */
        }
      });
    stream.getAudioTracks().forEach((track) => {
      if (track === shareAudio) return;
      try {
        track.stop();
      } catch {
        /* ignore */
      }
    });
    if (!media || media.readyState === 'ended') {
      dropShareAudio();
      shareStartRef.current = false;
      try {
        media?.stop();
      } catch {
        /* ignore */
      }
      const controls = await controlsPromise.catch(() => null);
      controls?.close();
      setHudNotice('No screen was selected.');
      return;
    }
    try {
      media.contentHint = shareProfile(videoModeRef.current).contentHint;
    } catch {
      /* Safari may reject the hint */
    }

    // The controls window had to be opened in the click (user gesture), before
    // we knew what the teacher would pick. An entire-screen capture would
    // record it (PiP is always on top; the popup is a normal window), so close
    // it now, before anything is published, and use the in-page controls.
    const surfaceKind = displaySurfaceOf(media);
    shareSurfaceRef.current = surfaceKind;
    setShareSurface(surfaceKind);
    rawShareRef.current = media;
    setHudCompact(true);
    setMaskFallback('');
    let controlsReady: Promise<ShareControlSurface | null> = controlsPromise;
    let mask: MaskPipeline | null = null;
    if (shareControlsPlacement(surfaceKind) === 'inline') {
      // Entire screen: keep the floating controls only if every published
      // frame can have the window painted black (Chrome/Edge insertable
      // streams + known screen geometry). Otherwise close it now, before
      // anything is published.
      const early = await controlsPromise.catch(() => null);
      let fallback: MaskFallback = '';
      // Freeze (Chrome/Edge): while the classroom tab is in front and focused
      // on the captured screen, students keep the last picture of the screen
      // instead of seeing the classroom page (lib/screenMask classTabOnCapturedScreen).
      const shareScreens = maskPipelineSupported() ? await resolveScreenGeometry() : null;
      const shouldFreeze = classTabFreeze(media, shareScreens);
      if (early) {
        const { width: fw, height: fh } = media.getSettings();
        const screens = shareScreens;
        let pipPos = { x: 0, y: 0 };
        try {
          pipPos = { x: early.window.screenX, y: early.window.screenY };
        } catch {
          /* unreadable → stays 0,0 → untrusted */
        }
        if (!maskPipelineSupported()) fallback = 'unsupported';
        else if (
          !windowPositionsTrusted({
            pip: pipPos,
            opener: { x: window.screenX, y: window.screenY },
            ua: navigator.userAgent || '',
          })
        )
          fallback = 'position';
        else if (!screens) fallback = 'screens';
        else if (!fw || !fh || !candidateScreens(screens, { width: fw, height: fh }).length) fallback = 'unsafe';
        else {
          maskWindowRef.current = early.window;
          // A clone: the old Room stopping the mask's output must not end the
          // capture itself (parked across a rejoin, lib/sharePark).
          mask = startMaskPipeline(media.clone(), {
            // The toolbar plus any chat / roster / video side windows.
            getWindows: () => [maskWindowRef.current, ...sideWindows()],
            screens,
            frozen: shouldFreeze,
            onUnsafe: (win) => {
              // Frame already blacked out. A side window whose position can no
              // longer be read is closed on its own; the toolbar takes
              // everything with it.
              if (closeSideWindowObject(win)) {
                setHudNotice('A side window could not be hidden from the share, so it was closed.');
                return;
              }
              maskWindowRef.current = null;
              closeAllSideWindows();
              attachShareSurface(null);
              setMaskFallback('unsafe');
            },
          });
          if (!mask) fallback = 'unsupported';
        }
      }
      // No floating controls to hide, but the freeze still needs the frame
      // pipeline (Chrome/Edge). Firefox / Safari publish the raw capture.
      let freezeOnly = false;
      if (!mask && maskPipelineSupported()) {
        mask = startMaskPipeline(media.clone(), { getWindows: () => [], screens: [], onUnsafe: () => undefined, frozen: shouldFreeze });
        freezeOnly = !!mask;
      }
      setShareFreeze(!!mask);
      if (mask && !freezeOnly) {
        maskRef.current = mask;
        setMaskActive(true);
        controlsReady = Promise.resolve(early);
        await mask.ready;
      } else {
        maskWindowRef.current = null;
        early?.close();
        controlsReady = Promise.resolve(null);
        setMaskFallback(fallback || 'unsupported');
        if (mask) {
          maskRef.current = mask;
          await mask.ready;
        }
      }
    }

    shareWantedRef.current = true;
    rawShareAudioRef.current = shareAudio;
    try {
      await publishScreenTracks(media, mask, shareAudio);
    } catch (e) {
      shareWantedRef.current = false;
      shareStartRef.current = false;
      dropShareAudio();
      try {
        media.stop();
      } catch {
        /* ignore */
      }
      mask?.stop();
      maskRef.current = null;
      maskWindowRef.current = null;
      rawShareRef.current = null;
      rawShareAudioRef.current = null;
      setMaskActive(false);
      setShareFreeze(false);
      const controls = await controlsReady.catch(() => null);
      controls?.close();
      shareSurfaceRef.current = '';
      setShareSurface('');
      console.warn('screen share', e);
      clog('media', { phase: 'fail', dev: 'screen', step: 'publish', err: errorName(e) });
      setScreenOn(false);
      setHudNotice(screenShareErrorMessage(e));
      return;
    }

    const controls = await controlsReady.catch(() => null);
    // Switched to the entire screen while publishing, with no mask: same rule.
    if (controls && !mask && shareControlsPlacement(displaySurfaceOf(media)) === 'inline') {
      controls.close();
      attachShareSurface(null);
      setMaskFallback('unsupported');
    } else {
      attachShareSurface(controls);
      controlsMissedRef.current = !controls;
    }
    // First share: ask once whether we may notify (closed-toolbar reminder, #103).
    askNotifyPermissionOnce();
    // No floating window: the controls render in this tab (InlineShareDock).
    // The monitor case explains itself in the dock; nothing else to say here.
    setScreenOn(true);
    setChatOpen(false);
    setRosterOpen(false);
    shareStartRef.current = false;
    await postStage('screen');

    const onMediaEnded = () => {
      if (!shareWantedRef.current || stageSwitchRef.current) return;
      if (
        room.state === ConnectionState.Reconnecting ||
        room.state === ConnectionState.SignalReconnecting
      ) {
        return;
      }
      endShareSession();
      void postStage('idle');
    };
    media.addEventListener('ended', onMediaEnded);
  }, [localParticipant, screenOn, isTeacher, postStage, endShareSession, attachShareSurface, room, resumeParkedShare, publishScreenTracks]);

  /**
   * Rejoin (Dec 14): publish the share the previous mount parked on this new
   * Room, without a new screen picker (lib/sharePark). The toolbar window
   * cannot open without a click, so it comes back on the teacher's next click
   * here (controlsMissedRef), as when it was blocked at the start.
   */
  const resumeShareRef = useRef<boolean | null>(null);
  if (resumeShareRef.current === null) {
    resumeShareRef.current = isTeacher && hasParkedShare();
    // Keeps the first room-state check from calling the stage stale.
    if (resumeShareRef.current) shareStartRef.current = true;
  }
  const resumeParkedCapture = useCallback(
    async (parked: ParkedShare) => {
      const media = parked.video;
      const surface = parked.surface || displaySurfaceOf(media);
      shareSurfaceRef.current = surface;
      setShareSurface(surface);
      rawShareRef.current = media;
      rawShareAudioRef.current = parked.audio;
      videoModeRef.current = parked.videoMode;
      setVideoModeState(parked.videoMode);
      setHudCompact(true);
      let mask: MaskPipeline | null = null;
      if (shareControlsPlacement(surface) === 'inline') {
        // Entire screen: no floating controls to hide yet; keep the freeze.
        if (maskPipelineSupported()) {
          const screens = await resolveScreenGeometry();
          mask = startMaskPipeline(media.clone(), { getWindows: () => [], screens: [], onUnsafe: () => undefined, frozen: classTabFreeze(media, screens) });
          if (mask) {
            maskRef.current = mask;
            await mask.ready;
          }
        }
        setShareFreeze(!!mask);
        setMaskFallback('unsupported');
      }
      shareWantedRef.current = true;
      try {
        await publishScreenTracks(media, mask, parked.audio);
      } catch (e) {
        console.warn('screen share resume', e);
        clog('media', { phase: 'fail', dev: 'screen', step: 'resume', err: errorName(e) });
        shareStartRef.current = false;
        endShareSession();
        setHudNotice('Your screen share stopped while the class reconnected. Share again to continue.');
        await postStage('idle');
        return;
      }
      attachShareSurface(null);
      controlsMissedRef.current = shareControlsPlacement(surface) !== 'inline';
      setScreenOn(true);
      setChatOpen(false);
      setRosterOpen(false);
      shareStartRef.current = false;
      clog('media', { phase: 'resume', dev: 'screen' });
      await postStage('screen');
      media.addEventListener('ended', () => {
        if (!shareWantedRef.current || stageSwitchRef.current) return;
        if (room.state === ConnectionState.Reconnecting || room.state === ConnectionState.SignalReconnecting) return;
        endShareSession();
        void postStage('idle');
      });
    },
    [publishScreenTracks, endShareSession, attachShareSurface, postStage, room]
  );
  useEffect(() => {
    if (!resumeShareRef.current || !localParticipant || !room) return;
    let done = false;
    const go = () => {
      if (done || room.state !== ConnectionState.Connected) return;
      done = true;
      resumeShareRef.current = false;
      const parked = takeParkedShare();
      if (!parked) {
        shareStartRef.current = false;
        return;
      }
      void resumeParkedCapture(parked);
    };
    room.on(RoomEvent.Connected, go);
    go();
    return () => {
      room.off(RoomEvent.Connected, go);
    };
  }, [localParticipant, room, resumeParkedCapture]);

  async function leave() {
    void exitFullscreenIfActive();
    if (isTeacher) markLeaving(code);
    // Student: show "You left" first (the server's removal from LiveKit would
    // otherwise arrive first and read as "removed by the teacher").
    if (!isTeacher) onFinished('left');
    await roomFetch(code, '/leave', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!isTeacher) return; // static "you left" screen already shown
    room?.disconnect();
    router.push('/teacher/dashboard');
  }

  function endClass() {
    markLeaving(code);
    setEndAsk(true);
  }

  async function confirmEndClass() {
    if (endingClass) return;
    setEndingClass(true);
    try {
      const res = await roomFetch(code, '/end', { method: 'POST' });
      if (!res.ok) {
        setHudNotice('Could not end the class. Everyone is still in the room.');
        setEndingClass(false);
        setEndAsk(false);
        return;
      }
      setEndAsk(false);
      void exitFullscreenIfActive();
      room?.disconnect();
      // Teacher: stay on the "Class finished" screen (it has a Dashboard button)
      // instead of jumping straight back to the dashboard.
      onClassEnded(classSessionIdRef.current);
    } catch {
      setHudNotice('Could not end the class. Everyone is still in the room.');
      setEndingClass(false);
      setEndAsk(false);
    }
  }

  /**
   * Student-video pages (lib/videoPages): Prev (-1) / Next (+1). Only the
   * new page's students then send camera video. Replaces the random rotation.
   */
  async function turnVideoPage(delta: number) {
    try {
      const res = await roomFetch(code, '/video-page', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delta }),
      });
      if (!res.ok) setHudNotice('Could not change the page of student videos. Please retry.');
    } catch {
      setHudNotice('Could not reach the server. Please retry.');
    }
    refresh();
  }

  /** Ask an unlocked student to unmute (Dec 3, #105). They decide; we wait for the answer. */
  async function askUnmute(participantId: string) {
    const who = (state?.admitted ?? []).find((p) => p.id === participantId);
    if (askingIds.has(participantId)) return;
    const res = await roomFetch(code, '/unmute-ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId }),
    }).catch(() => null);
    if (!res?.ok) {
      const err = res ? await res.json().then((d: { error?: string }) => d?.error, () => undefined) : undefined;
      setHudNotice(`${who?.displayName ? `${who.displayName}: ` : ''}${err || 'Could not ask them to unmute'}`);
      return;
    }
    setAskingIds((cur) => new Set(cur).add(participantId));
    // No answer arrives if the student left: stop waiting a little after their pop-up closes.
    window.setTimeout(() => {
      setAskingIds((cur) => {
        if (!cur.has(participantId)) return cur;
        const next = new Set(cur);
        next.delete(participantId);
        return next;
      });
    }, ASK_MS + 5000);
  }

  /**
   * Locked or muted mic (Dec 6): one click unlocks and asks the student to
   * unmute, so the teacher never has to click twice. They still decide.
   */
  async function unlockAndAsk(participantId: string) {
    if (await muteStudent(participantId, false)) await askUnmute(participantId);
  }

  /** Ask a student to turn their camera on (Dec 6, #116). Never switched on remotely. */
  async function askCamera(participantId: string) {
    const who = (state?.admitted ?? []).find((p) => p.id === participantId);
    if (cameraAskingIds.has(participantId)) return;
    const res = await roomFetch(code, '/camera-ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId }),
    }).catch(() => null);
    if (!res?.ok) {
      const err = res ? await res.json().then((d: { error?: string }) => d?.error, () => undefined) : undefined;
      setHudNotice(`${who?.displayName ? `${who.displayName}: ` : ''}${err || 'Could not ask them to turn the camera on'}`);
      return;
    }
    setHudNotice(`Asked ${who?.displayName || 'the student'} to turn their camera on.`);
    setCameraAskingIds((cur) => new Set(cur).add(participantId));
    window.setTimeout(() => {
      setCameraAskingIds((cur) => {
        if (!cur.has(participantId)) return cur;
        const next = new Set(cur);
        next.delete(participantId);
        return next;
      });
    }, ASK_MS + 5000);
  }

  /** Tile chat button (#112): private chat with that student, cursor in the box. */
  function openChatWith(participantId: string) {
    setChatTo(participantId);
    setChatOpen(true);
    setChatFocusSeq((n) => n + 1);
  }

  /**
   * Mute / unmute one student, one click each (several can be unmuted
   * together). Dec 1: camera on or off; the class mic rule may also let
   * students unmute themselves (lib/micRules).
   */
  async function muteStudent(participantId: string, muted: boolean): Promise<boolean> {
    const who = (state?.admitted ?? []).find((p) => p.id === participantId);
    setMuteOverrides((cur) => ({ ...cur, [participantId]: muted }));
    const res = await roomFetch(code, '/mute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId, muted }),
    }).catch(() => null);
    const ok = !!res?.ok;
    if (!ok) {
      setMuteOverrides((cur) => {
        const next = { ...cur };
        delete next[participantId];
        return next;
      });
      const err = res ? await res.json().then((d: { error?: string }) => d?.error, () => undefined) : undefined;
      setHudNotice(`${who?.displayName ? `${who.displayName}: ` : ''}${err || (muted ? 'Could not mute' : 'Could not unmute')}`);
    }
    refresh();
    return ok;
  }

  /** Class mic rule (Dec 1, lib/micRules): who may switch student mics on. */
  async function setMicRule(rule: MicRule) {
    const res = await roomFetch(code, '/mic-rule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rule }),
    }).catch(() => null);
    if (!res?.ok) setHudNotice('Could not change the microphone setting. Please retry.');
    refresh();
  }

  /** Mute every student. There is no "unmute all" (Nov 25). */
  async function muteAllStudents() {
    await roomFetch(code, '/mute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ all: true, muted: true }),
    });
    refresh();
  }

  async function removeStudent(participantId: string) {
    try {
      const res = await roomFetch(code, '/leave', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantId }),
      });
      const data = await res.json().catch(() => ({}));
      setHudNotice(res.ok
        ? 'Student removed from the class. They can join again from the school app.'
        : data.error || 'Could not remove student. Please retry.');
    } catch {
      setHudNotice('Could not reach the server. Please retry.');
    }
    refresh();
  }

  // Share window (Dec 1): Videos / Chat / Roster open as panels inside the
  // one always-on-top share-controls window, not as separate pop-ups (those
  // carried Chrome's "Stop sharing" bar). The Videos panel hands us its mount.
  const [hudVideos, setHudVideos] = useState<{ el: HTMLElement; box: { w: number; h: number } } | null>(null);
  const onHudVideosHost = useCallback((el: HTMLElement | null, box: { w: number; h: number } | null) => {
    setHudVideos((cur) => {
      if (!el || !box) return cur ? null : cur;
      if (cur && cur.el === el && cur.box.w === box.w && cur.box.h === box.h) return cur;
      return { el, box };
    });
  }, []);
  useEffect(() => {
    if (!screenOn || !shareMount) setHudVideos(null);
  }, [screenOn, shareMount]);

  // Whiteboard (teacher): exclusive with the screen share.
  const [wbOpen, setWbOpen] = useState(false);
  /** Paused board (Dec 3): kept for this class; the Whiteboard button reopens it. */
  const [wbPaused, setWbPaused] = useState(false);
  // YouTube watch together (Dec 6): the class's video and the teacher's controls.
  const ytHeld = useYoutubeView(state?.youtube);
  const [ytDialog, setYtDialog] = useState(false);
  const [ytCompact, setYtCompact] = useState(false);
  const ytPost = useCallback(
    async (body: Record<string, unknown>): Promise<string | null> => {
      const res = await roomFetch(code, '/youtube', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
      if (!res) return 'Could not reach the server.';
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return j.error || 'Could not show the video.';
      return null;
    },
    [code]
  );
  const stopYoutube = useCallback(() => {
    setYtCompact(false);
    void ytPost({ action: 'stop' }).then(() => refresh());
  }, [ytPost, refresh]);
  /** Student videos stay up when the board opens. The meeting bar can hide them. */
  const [wbVideosOn, setWbVideosOn] = useState(true);
  /** In-tab class panel while sharing without a separate videos window. */
  const [shareVideosOn, setShareVideosOn] = useState(true);
  // Fresh teacher session: reopen a board this tab still has, or clear a stale flag.
  const wbChecked = useRef(false);
  useEffect(() => {
    if (!isTeacher || !state || wbChecked.current) return;
    wbChecked.current = true;
    // A board saved in this tab belongs to its own class only.
    forgetBoardOfOtherClass(code, state.classInfo?.classSessionId);
    if (!state.whiteboard) {
      if (hasSavedBoard(code)) setWbPaused(true);
      return;
    }
    if (hasSavedBoard(code)) setWbOpen(true);
    else void roomFetch(code, '/whiteboard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'off' }) });
  }, [isTeacher, state, code]);
  const wbStopRef = useRef<(() => void) | null>(null);
  const closeWhiteboard = useCallback((opts?: { keepParkedShare?: boolean }) => {
    setWbOpen(false);
    // Board closed without going back to the share: really stop the parked share.
    if (!opts?.keepParkedShare) void releaseParkedShare();
    void roomFetch(code, '/whiteboard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'off' }) });
  }, [code, releaseParkedShare]);
  /** Stop: students stop seeing it and the board is cleared. */
  const stopWhiteboard = useCallback(() => {
    setWbPaused(false);
    if (wbStopRef.current) wbStopRef.current();
    else closeWhiteboard();
  }, [closeWhiteboard]);

  const serverCap = state?.maxVisibleVideos;

  function setStudentCameraCap(studentSlots: number) {
    const maxVisibleVideos = Math.min(6, Math.max(1, studentSlots));
    setSampleCap(maxVisibleVideos);
    capQueue.current = capQueue.current
      .catch(() => undefined)
      .then(async () => {
        const res = await roomFetch(code, '/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ maxVisibleVideos }),
        });
        if (!res.ok) {
          setSampleCap(null);
          setHudNotice('Could not change how many student cameras are on screen.');
        }
        refresh();
      });
  }

  const serverHand = !!(state?.me?.handRaised ?? (state?.raisedHands ?? []).includes(state?.me?.id || ''));
  const [handOverride, setHandOverride] = useState<boolean | null>(null);
  const handRaised = handOverride ?? serverHand;

  useEffect(() => {
    if (handOverride !== null && serverHand === handOverride) setHandOverride(null);
  }, [handOverride, serverHand]);

  async function toggleHand() {
    if (isTeacher) return;
    const next = !handRaised;
    setHandOverride(next);
    if (next) {
      void queryMediaPermission('microphone').then(async (q) => {
        if (q.state === 'prompt') {
          const res = await requestSeparatePermission('microphone');
          if (!res.ok) setMicIssue(res.issue);
        }
      });
    }
    try {
      const res = await roomFetch(code, '/hand', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ raised: next }),
      });
      if (!res.ok) setHandOverride(null);
      refresh();
    } catch (e) {
      setHandOverride(null);
      console.warn('hand', e);
    }
  }

  const [muteOverrides, setMuteOverrides] = useState<Record<string, boolean>>({});
  useEffect(() => {
    // Drop an override once the server agrees (or the student left).
    setMuteOverrides((cur) => {
      const ids = Object.keys(cur);
      if (!ids.length) return cur;
      const next = { ...cur };
      for (const id of ids) {
        const p = state?.admitted?.find((x) => x.id === id);
        if (!p || !!p.mutedByTeacher === cur[id]) delete next[id];
      }
      return Object.keys(next).length === ids.length ? cur : next;
    });
  }, [state?.admitted]);
  // Roster panel: students only (the teacher is not listed), raised hands
  // first by raise time, then pinned, then by name. Two devices of one
  // student count once, same rule as admin "Students connected".
  const rosterStudents = distinctConnectedStudents(
    sortRoster(
      (state?.admitted ?? [])
        .filter((p) => p.role === 'STUDENT' && !isRosterDropped(p.livekitIdentity, droppedStudents, Date.now()))
        .map((p) => ({
          ...p,
          handRaised: !!(p.handRaised || (state?.raisedHands ?? []).includes(p.id)),
          // Item 14: per-student mute flips at once; the server state confirms it.
          mutedByTeacher: p.id in muteOverrides ? muteOverrides[p.id] : p.mutedByTeacher,
        }))
    ).map((p) => ({
      ...p,
      identity: p.livekitIdentity,
      studentId: p.studentId ?? null,
    }))
  );
  const studentCount = rosterStudents.length;
  // Dec 1 (the speaking pop-up is gone): students whose mic is on get a tile
  // first in the teacher's videos panel, camera or not.
  const speakers = isTeacher
    ? rosterStudents
        .filter((p) => micLive.has(p.livekitIdentity) && !videoHidden(p.livekitIdentity, { dropped: droppedStudents, now: Date.now(), liveRoster }))
        .map((p) => ({ identity: p.livekitIdentity, name: p.displayName }))
    : [];
  /** Raised hands, earliest first: shown in the chat panel so they stay in
   * sight while the roster is closed. */
  const raisedHands = rosterStudents
    .filter((p) => p.handRaised)
    .map((p) => ({ id: p.id, displayName: p.displayName, gradeDivision: p.gradeDivision, rollNumber: p.rollNumber }));
  // Teacher: raised hands and unread chat in the tab title, so they show in
  // the tab strip / taskbar while the teacher looks at the shared display.
  const handsN = isTeacher ? raisedHands.length : 0;
  const unreadN = isTeacher ? chatUnread : 0;
  useTabTitle(teacherTabTitle(pageTitle(state?.name || 'Class'), handsN, unreadN));
  useEffect(
    () => () => {
      if (typeof document !== 'undefined') document.title = document.title.replace(/^\([^)]*\)\s*/, '');
    },
    []
  );
  const focusAlertCount = countFocusAlerts((state?.admitted ?? []).filter((a) => a.role === 'STUDENT'));
  /** LiveKit identity → fullscreen alert label, for the Class panel tiles. */
  const focusByIdentity = useMemo(() => {
    const m: Record<string, string> = {};
    for (const a of state?.admitted ?? []) {
      if (a.role !== 'STUDENT' || !isFocusAlert(a.focus)) continue;
      const label = focusLabel(a.focus, a.focusIphone);
      if (label) m[a.livekitIdentity] = label;
    }
    return m;
  }, [state?.admitted]);

  // Teacher layout: the Class panel docks to the stage's corner and the stage
  // makes room for it (left column when expanded, top band when minimized or
  // narrow) instead of being covered by a floating window, shared or not.
  const shareLayout = isTeacher && (screenOn || stageMode === 'screen');
  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const [dockArea, setDockArea] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);
  const [dockSpace, setDockSpace] = useState({ left: 0, top: 0 });
  const onDockSpace = useCallback((next: { left: number; top: number }) => {
    setDockSpace((prev) => (prev.left === next.left && prev.top === next.top ? prev : next));
  }, []);
  useEffect(() => {
    if (!isTeacher) {
      setDockArea(null);
      return;
    }
    const el = stageWrapRef.current;
    if (!el) return;
    const read = () => {
      const r = el.getBoundingClientRect();
      const next = {
        top: Math.round(r.top),
        left: Math.round(r.left),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
      setDockArea((prev) =>
        prev &&
        prev.top === next.top &&
        prev.left === next.left &&
        prev.width === next.width &&
        prev.height === next.height
          ? prev
          : next
      );
    };
    read();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(read) : null;
    ro?.observe(el);
    window.addEventListener('resize', read);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', read);
    };
  }, [isTeacher]);

  // Teacher video layout (see overlaySlots): fill the stage on the class
  // home, a floating 2 / 4 / 6 window while sharing or on the whiteboard.
  const videoOverlay = isTeacher && (shareLayout || wbOpen);
  const teacherSlots: PanelSlots = videoOverlay ? overlaySlots : 6;
  const wasOverlay = useRef(false);
  useEffect(() => {
    if (videoOverlay && !wasOverlay.current) {
      // Every share / whiteboard starts with the small window. The whiteboard
      // opens it; a share does not (Dec 3, #95): the videos are one click away
      // on the share toolbar, so nothing floats over the class tab.
      setOverlaySlots(2);
      setShareVideosOn(false);
      setWbVideosOn(true);
    }
    wasOverlay.current = videoOverlay;
  }, [videoOverlay]);
  useEffect(() => {
    if (!isTeacher || !serverCap) return;
    const want = studentCapForSlots(teacherSlots);
    if (serverCap !== want && sampleCap !== want) setStudentCameraCap(want);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTeacher, serverCap, teacherSlots]);
  const closeVideoWindow = () => {
    if (sideWindow('videos')) closeSideWindow('videos');
    else if (wbOpen) setWbVideosOn(false);
    else setShareVideosOn(false);
  };

  /** One spotlighted student at a time. Null clears it. */
  /** Add / remove one student from the spotlight (up to 4, Dec 1). */
  async function setSpotlight(participantId: string, on: boolean) {
    try {
      const res = await roomFetch(code, '/spotlight', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantId, on }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setHudNotice((data as { error?: string }).error || 'Could not change spotlight');
      }
    } catch {
      setHudNotice('Could not change spotlight');
    }
    refresh();
  }

  /** Teacher pins / unpins a student's video (roster, class panel tile, share HUD). */
  async function togglePin(participantId: string, pinned: boolean) {
    try {
      const res = await roomFetch(code, '/pin-student', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantId, pinned }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setHudNotice((data as { error?: string }).error || `Could not change the pin (${res.status})`);
        return;
      }
      refresh();
    } catch {
      setHudNotice('Could not change the pin');
    }
  }
  const pinnedIdentities = useMemo(
    () =>
      (state?.admitted ?? [])
        .filter((p) => p.role === 'STUDENT' && p.pinned)
        .sort((a, b) => (a.pinnedAt ?? 0) - (b.pinnedAt ?? 0))
        .map((p) => p.livekitIdentity),
    [state?.admitted]
  );
  const participantIdByIdentity = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of state?.admitted ?? []) m.set(p.livekitIdentity, p.id);
    return m;
  }, [state?.admitted]);

  /** Teacher lowers a student's raised hand. Shared by the roster and the HUD. */
  async function lowerHand(participantId: string) {
    try {
      const res = await roomFetch(code, '/hand', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantId, raised: false }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        console.error('Lower hand failed', res.status, data);
        setHudNotice(
          (data as { error?: string }).error || `Could not lower hand (${res.status})`
        );
        return;
      }
      refresh();
    } catch (e) {
      console.error('Lower hand error', e);
      setHudNotice('Could not lower hand');
    }
  }
  /** Raised hand → give the student the floor: unmute them, then lower the hand. */
  async function letSpeak(participantId: string) {
    // Camera off: the hand stays up, the teacher sees "Camera must be on".
    if (await muteStudent(participantId, false)) await lowerHand(participantId);
  }
  const mutedStudentIds = useMemo(
    () => new Set((state?.admitted ?? []).filter((p) => p.role === 'STUDENT' && p.mutedByTeacher).map((p) => p.id)),
    [state?.admitted]
  );
  // —— Student drawing permission: whiteboard only (drawActions.ts, lib/drawLogic.ts) ——
  const drawActions = useDrawingActions(code);
  // Annotation (Nov 27): the teacher lets a student annotate the whiteboard
  // from the roster; students cannot ask. Allowed students get the
  // annotation tools on their board.
  const myDrawState: 'off' | 'drawing' = state?.me?.canDraw ? 'drawing' : 'off';
  const prevServerDraw = useRef(myDrawState);
  useEffect(() => {
    const prev = prevServerDraw.current;
    prevServerDraw.current = myDrawState;
    if (isTeacher || prev === myDrawState) return;
    setHudNotice(myDrawState === 'drawing' ? 'Your teacher lets you annotate the whiteboard. Use the pen on the left.' : 'Your teacher turned off annotation for you.');
  }, [isTeacher, myDrawState]);
  async function allowDrawing(participantId: string) {
    const err = await drawActions.allow(participantId);
    if (err) setHudNotice(err);
    refresh();
  }
  async function revokeDrawing(participantId?: string) {
    const err = await drawActions.revoke(participantId);
    if (err) setHudNotice(err);
    refresh();
  }


  // Student: the measured height of the controls box, as --student-controls-h
  // on the stage. On a portrait phone the controls are a row at the bottom and
  // the status + class-info corner (.stage-bottom-left) sits just above them.
  const studentControlsObs = useRef<ResizeObserver | null>(null);
  const studentControlsRef = useCallback((el: HTMLDivElement | null) => {
    studentControlsObs.current?.disconnect();
    studentControlsObs.current = null;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const stage = el.parentElement;
    const apply = () => stage?.style.setProperty('--student-controls-h', `${Math.ceil(el.getBoundingClientRect().height)}px`);
    apply();
    const obs = new ResizeObserver(apply);
    obs.observe(el);
    studentControlsObs.current = obs;
  }, []);

  const micLimitOn = (state?.micLimit ?? 0) > 0;
  const micWaiting = !!state?.me?.micWaiting;
  // Students ask to speak with Raise hand (the separate "Ask to speak" button
  // was removed on Nov 22: it duplicated the hand). The teacher's raised-hands
  // bar has "Let … speak" (unmutes and lowers it).
  // Shown with or without a mic limit (Nov 22).
  const askByHand = !isTeacher && effectiveMuted;
  // Dec 1: turning the camera on asks which one when the device has two or
  // more (Front / Back on phones and tablets, names on computers); the next
  // click turns it off. Asked every time.
  const [camPick, setCamPick] = useState<CameraChoice[] | null>(null);
  const turnCameraOn = useCallback(() => {
    setCamIssue(null);
    setCamRetryTick((t) => t + 1);
    setCamOn(true);
  }, []);
  // Dec 7: wanted on but blocked (browser, device or another app): the buttons
  // show it as off with a "!", and a tap asks again from that tap instead of
  // silently switching it off.
  const camBlocked = camOn && !!camIssue;
  const micBlocked = micOn && !!micIssue;
  const retryCamera = useCallback(() => {
    // Ask straight from this tap (lib/permissions requestPermissionFromTap).
    void requestPermissionFromTap('camera').then((r) => {
      if (!r.ok) return setCamIssue(r.issue);
      setCamIssue(null);
      setCamOn(true);
      setCamRetryTick((t) => t + 1);
    });
  }, []);
  const retryMic = useCallback(() => {
    primeVoiceAudio(isTeacher);
    void requestPermissionFromTap('microphone').then((r) => {
      if (!r.ok) return setMicIssue(r.issue);
      setMicIssue(null);
      setMicOn(true);
      setMicRetryTick((t) => t + 1);
    });
  }, [isTeacher]);
  const toggleCameraWithChoice = useCallback(() => {
    if (camBlocked) {
      retryCamera();
      return;
    }
    if (camOn) {
      setCamIssue(null);
      setCamOn(false);
      return;
    }
    void listCameraOptions().then((opts) => {
      if (opts.length >= 2) setCamPick(opts);
      else {
        setCameraChoice(null);
        turnCameraOn();
      }
    });
  }, [camOn, camBlocked, retryCamera, turnCameraOn]);
  // Unmute requests (Dec 3, #105): server-originated packets only.
  const meIdRef = useRef<string | null>(null);
  meIdRef.current = state?.me?.id ?? null;
  const namesRef = useRef<Map<string, string>>(new Map());
  namesRef.current = new Map((state?.admitted ?? []).map((p) => [p.id, p.displayName]));
  useEffect(() => {
    if (!room) return;
    const onData = (payload: Uint8Array, participant?: { identity?: string }, _k?: unknown, topic?: string) => {
      if (topic !== SIGNAL_TOPIC || senderKind(participant?.identity) !== 'server') return; // server only
      let raw: unknown;
      try {
        raw = JSON.parse(new TextDecoder().decode(payload));
      } catch {
        return;
      }
      // Admin started / ended a talk (server only, sent to the teacher only).
      const st = raw as { type?: unknown; on?: unknown; mode?: unknown; adminName?: unknown; voiceIdentity?: unknown; observerIdentity?: unknown };
      if (isTeacher && st && st.type === 'staff-talk') {
        if (st.on === true && (st.mode === 'class' || st.mode === 'private') && typeof st.voiceIdentity === 'string' && typeof st.observerIdentity === 'string') {
          setStaffTalkPush({ mode: st.mode, adminName: String(st.adminName || 'School admin'), voiceIdentity: st.voiceIdentity, observerIdentity: st.observerIdentity, since: Date.now() });
        } else setStaffTalkPush(null);
        void refreshRef.current?.();
        return;
      }
      const cam = decodeCameraPacket(raw);
      if (cam) {
        if (cam.type === 'camera-ask' && !isTeacher && cam.participantId === meIdRef.current) {
          setCameraAsk({ until: Math.min(cam.until, Date.now() + ASK_MS) });
        } else if (cam.type === 'camera-answer' && isTeacher) {
          setCameraAskingIds((cur) => {
            if (!cur.has(cam.participantId)) return cur;
            const next = new Set(cur);
            next.delete(cam.participantId);
            return next;
          });
          setHudNotice(cameraAnswerNote(namesRef.current.get(cam.participantId) || 'The student', cam.answer));
        }
        return;
      }
      const pkt = decodeUnmutePacket(raw);
      if (!pkt) return;
      if (pkt.type === 'unmute-ask' && !isTeacher && pkt.participantId === meIdRef.current) {
        setUnmuteAsk({ until: Math.min(pkt.until, Date.now() + ASK_MS) });
        // The teacher may have unlocked the mic in the same click (Dec 6):
        // read the new state now rather than at the next poll.
        refreshRef.current();
      } else if (pkt.type === 'unmute-answer' && isTeacher) {
        setAskingIds((cur) => {
          if (!cur.has(pkt.participantId)) return cur;
          const next = new Set(cur);
          next.delete(pkt.participantId);
          return next;
        });
        setHudNotice(unmuteAnswerNote(namesRef.current.get(pkt.participantId) || 'The student', pkt.answer));
      }
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room, isTeacher]);
  const answerUnmute = useCallback(
    (answer: UnmuteAnswer) => {
      setUnmuteAsk(null);
      void roomFetch(code, '/unmute-ask/answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer }),
      }).catch(() => undefined);
    },
    [code]
  );
  const answerCamera = useCallback(
    (answer: CameraAnswer) => {
      setCameraAsk(null);
      void roomFetch(code, '/camera-ask/answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer }),
      }).catch(() => undefined);
    },
    [code]
  );
  useEffect(() => {
    if (!cameraAsk) return;
    const t = window.setTimeout(() => answerCamera('timeout'), Math.max(0, cameraAsk.until - Date.now()));
    return () => window.clearTimeout(t);
  }, [cameraAsk, answerCamera]);
  // The camera came on by itself while the pop-up is up: that is a yes.
  useEffect(() => {
    if (cameraAsk && camOn) answerCamera('on');
  }, [cameraAsk, camOn, answerCamera]);
  // The pop-up lapses after 30 s: the student stays muted and the teacher is told.
  useEffect(() => {
    if (!unmuteAsk) return;
    const t = window.setTimeout(() => answerUnmute('timeout'), Math.max(0, unmuteAsk.until - Date.now()));
    return () => window.clearTimeout(t);
  }, [unmuteAsk, answerUnmute]);
  // Teacher left / locked the mic again while the pop-up is up: drop it quietly.
  // Only a *change* to locked counts: the ask can arrive before this client's
  // state poll has seen the unlock (the server already refused locked mics).
  const wasMutedRef = useRef(effectiveMuted);
  useEffect(() => {
    const lockedNow = effectiveMuted && !wasMutedRef.current;
    wasMutedRef.current = effectiveMuted;
    if (unmuteAsk && (lockedNow || micLockedNoTeacher)) setUnmuteAsk(null);
  }, [unmuteAsk, effectiveMuted, micLockedNoTeacher]);

  /**
   * "Unmute" tapped while this page still shows the mic locked: the request
   * only comes once the server has unlocked it (Dec 6, one-click unlock), so
   * the state poll is just behind. Remember the tap and switch the mic on as
   * soon as the unlock shows (within a few seconds).
   */
  const pendingUnmuteRef = useRef(0);
  useEffect(() => {
    if (isTeacher || effectiveMuted || micLockedNoTeacher || !pendingUnmuteRef.current) return;
    const fresh = Date.now() - pendingUnmuteRef.current < 10_000;
    pendingUnmuteRef.current = 0;
    if (!fresh) return;
    setMicIssue(null);
    setMicRetryTick((t) => t + 1);
    setMicOn(true);
  }, [isTeacher, effectiveMuted, micLockedNoTeacher]);

  const controlsProps = {
    micOn: micOn && !effectiveMuted,
    camOn,
    micBlocked: micBlocked && !effectiveMuted,
    camBlocked,
    screenOn: isTeacher ? screenOn : coSharing,
    onToggleMic: () => {
      if ((effectiveMuted || micLockedNoTeacher) && !isTeacher) return;
      if (micBlocked) return retryMic();
      const turningOff = micOn;
      // In the click itself: Safari starts audio processing only from a tap.
      if (!turningOff) {
        primeVoiceAudio(isTeacher);
        setMicIssue(null);
        setMicRetryTick((t) => t + 1);
      } else {
        setMicIssue(null);
      }
      setMicOn((v) => !v);
      if (!isTeacher && micLimitOn && !effectiveMuted && turningOff) {
        void roomFetch(code, '/mic', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ want: false }),
        }).then(() => refresh());
      }
    },
    onToggleCam: () => toggleCameraWithChoice(),
    onToggleScreen: () => {
      if (isCo) return void toggleCoShare();
      // One share at a time in a staff meeting (Dec 11 Part 5).
      if (!screenOn && coShare) {
        setHudNotice(`${coShare.name} is sharing. Stop their share first (one share at a time).`);
        return;
      }
      // Screen share and whiteboard are exclusive: starting a share closes the board.
      if (!screenOn && wbOpen) closeWhiteboard({ keepParkedShare: true });
      // A YouTube video closes when a share starts (one thing on the stage).
      if (!screenOn && ytHeld) stopYoutube();
      void toggleScreen();
    },
    whiteboardOn: wbOpen,
    whiteboardPaused: wbPaused && !wbOpen,
    onYoutube: isTeacher ? () => (ytHeld ? stopYoutube() : setYtDialog(true)) : undefined,
    youtubeOn: !!ytHeld,
    onToggleWhiteboard: isTeacher
      ? () => {
          if (wbOpen) return closeWhiteboard();
          if (ytHeld) stopYoutube();
          setWbPaused(false);
          void roomFetch(code, '/whiteboard', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'on' }),
          });
          if (!screenOn) {
            setWbOpen(true);
            return;
          }
          const unpublishThenOpen = () => {
            let opened = false;
            const onUnpub = (pub: LocalTrackPublication) => {
              if (pub?.source !== Track.Source.ScreenShare) return;
              if (opened) return;
              opened = true;
              room.off(RoomEvent.LocalTrackUnpublished, onUnpub);
              setWbOpen(true);
            };
            room.on(RoomEvent.LocalTrackUnpublished, onUnpub);
            void toggleScreen().finally(() => {
              if (opened) return;
              opened = true;
              room.off(RoomEvent.LocalTrackUnpublished, onUnpub);
              setWbOpen(true);
            });
          };
          // Preferred: park the share (mute only, no republish / renegotiation).
          void parkShare().then((parked) => {
            if (parked) setWbOpen(true);
            else unpublishThenOpen();
          });
        }
      : undefined,
    videoPanelLabel: isTeacher ? undefined : w(studentVideoModeLabel(studentVideoMode)),
    videoPanelShortLabel: isTeacher ? undefined : w(studentVideoModeShortLabel(studentVideoMode)),
    onCycleVideoPanel: isTeacher ? undefined : () => setStudentVideoMode((m) => nextStudentVideoMode(m)),
    micWaitNote:
      !isTeacher && micWaiting
        ? `Waiting to speak${state?.me?.micPosition ? ` (#${state.me.micPosition})` : ''}`
        : askByHand && handRaised
          ? 'Hand raised. Your teacher can let you speak.'
          : // Dec 14: an open mic near speakers sends the video back to the class.
            !isTeacher && ytHeld && micOn && !effectiveMuted
            ? w(VIDEO_HEADPHONES_NOTE)
            : null,
    onLeave: leave,
    isTeacher,
    canPublishVideo: effectiveCanPublish,
    mutedByTeacher: effectiveMuted,
    mutedNote:
      !isTeacher && effectiveMuted && state?.me?.micHeldForVideo
        ? w(MIC_HELD_FOR_VIDEO_NOTE)
        : !isTeacher && effectiveMuted && state?.micRule === 'camera' && !camOn
          ? 'Turn your camera on to unmute'
          : null,
    micLockReason: micLockedNoTeacher ? MIC_LOCKED_NO_TEACHER : null,
    showScreenShare: isTeacher || isCo,
    showRoster: isCo,
    handRaised,
    onToggleHand: isTeacher ? undefined : toggleHand,
  };
  // Dec 6 (#111 #112 #116): what each video tile's controls show and do.
  const myIdentity = localParticipant?.identity ?? null;
  const studentsByIdentity = new Map(rosterStudents.map((p) => [p.livekitIdentity, p]));
  // Staff meeting chat (Dec 11, owner's rule): a joiner messages the
  // presenter or the co-presenter only; the co-presenter may also reply to
  // any joiner (lib/meetingChat).
  const meetingChatTargets: { id: string; label: string }[] | undefined = (() => {
    if (isTeacher || !state?.staffMeeting) return undefined;
    const me = state.me?.id;
    const list = [{ id: 'teacher', label: `${state.teacherName || 'Presenter'} (presenter)` }];
    const here = new Set(remoteKey ? remoteKey.split(',') : []);
    const connected = rosterStudents.filter((p) => p.id !== me && here.has(p.livekitIdentity));
    const co = connected.find((p) => p.id === state.coPresenterId);
    if (isCo) {
      for (const p of naturalSortBy(connected, (p) => p.displayName)) list.push({ id: p.id, label: p.displayName });
    } else if (co && co.id !== me) {
      list.push({ id: co.id, label: `${co.displayName} (co-presenter)` });
    }
    return list;
  })();
  const openMeetingChat = (to: string) => {
    setMeetingChatTo(to);
    setChatOpen(true);
    setChatFocusSeq((n) => n + 1);
  };
  const tileView = (identity: string): TileView | null => {
    if (identity === myIdentity) {
      const locked = !isTeacher && (effectiveMuted || micLockedNoTeacher);
      return {
        mic: locked
          ? { label: 'your teacher controls your mic', disabled: true, tone: 'locked', onClick: () => undefined }
          : { label: controlsProps.micOn ? 'Tap to mute' : 'Tap to unmute', onClick: controlsProps.onToggleMic, tone: controlsProps.micOn ? 'live' : 'allowed' },
        cam: { on: camOn, label: camOn ? 'Your camera is on' : 'Your camera is off' },
        hand: !isTeacher && handRaised ? { label: 'Your hand is raised' } : undefined,
      };
    }
    const st = studentsByIdentity.get(identity);
    // Staff meeting (Dec 11 Part 6): the presenter's tile has chat too
    // (joiners message the presenter; camera and mic show their live state).
    if (!st && !isTeacher && state?.staffMeeting && teacherIdentities.includes(identity)) {
      return { chat: { label: w('Chat with the teacher'), onClick: () => openMeetingChat('teacher') } };
    }
    if (!st) return null;
    const camOnNow = !!st.camOn;
    if (!isTeacher) {
      const canChat = !!meetingChatTargets?.some((t) => t.id === st.id);
      return {
        ...(canChat ? { chat: { label: `Private chat with ${st.displayName}`, onClick: () => openMeetingChat(st.id) } } : {}),
        // Staff meeting: everyone's camera is received, so the tile reads it live.
        cam: state?.staffMeeting ? undefined : { on: camOnNow, label: camOnNow ? `${st.displayName}: camera on` : `${st.displayName}: camera off` },
        hand: st.handRaised ? { label: `${st.displayName} raised a hand` } : undefined,
      };
    }
    const mic = rosterMicState({
      name: st.displayName,
      mutedByTeacher: !!st.mutedByTeacher,
      micLive: micLive.has(st.livekitIdentity),
      camOn: st.camOn,
      rule: state?.micRule,
      asking: askingIds.has(st.id),
    });
    const camAsking = cameraAskingIds.has(st.id);
    return {
      mic: {
        label: mic.label,
        disabled: mic.disabled,
        tone: mic.state,
        onClick: () => void (mic.action === 'ask' ? askUnmute(st.id) : mic.action === 'allow' ? unlockAndAsk(st.id) : muteStudent(st.id, true)),
      },
      chat: { label: `Private chat with ${st.displayName}`, onClick: () => openChatWith(st.id) },
      ...(st.micBlocked ? { micBlocked: `${micBlockedLabel(st.micBlocked)}. ${micBlockedTitle(st.micBlocked)}` } : {}),
      hand: st.handRaised ? { label: `${st.displayName} raised a hand. Tap to lower it`, onClick: () => void lowerHand(st.id) } : undefined,
      cam: camOnNow
        ? { on: true, label: `${st.displayName}: camera on` }
        : camAsking
          ? { on: false, label: `Asked ${st.displayName} to turn the camera on. Waiting for their answer`, pending: true, disabled: true, onClick: () => undefined }
          : { on: false, label: `${st.displayName}: camera off. Tap to ask them to turn it on`, onClick: () => void askCamera(st.id) },
    };
  };
  const withDrawing = (node: ReactNode) => <TileControlsProvider value={tileView}>{node}</TileControlsProvider>;

  const cameraAskEl = !isTeacher && cameraAsk ? (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/50 px-4" role="presentation">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="camera-ask-title"
        data-testid="camera-ask"
        className="w-full max-w-sm rounded-2xl border border-white/15 bg-ink-900 p-5 text-center shadow-2xl"
      >
        <p id="camera-ask-title" className="text-base font-semibold text-white">
          {CAMERA_ASK_TITLE}
        </p>
        <p className="mt-1 text-sm text-slate-300">Your camera stays off unless you choose Turn on.</p>
        <div className="mt-4 flex justify-center gap-3">
          <button
            type="button"
            className="btn-primary px-4 py-2"
            data-testid="camera-ask-yes"
            onClick={() => {
              // In the tap itself, so the browser can show its permission prompt.
              if (!camOn) toggleCameraWithChoice();
              const perms = (navigator as Navigator & { permissions?: Permissions }).permissions;
              void (perms?.query({ name: 'camera' as PermissionName }) ?? Promise.resolve(null))
                .catch(() => null)
                .then((st) => answerCamera(st?.state === 'denied' ? 'blocked' : 'on'));
            }}
          >
            Turn on
          </button>
          <button type="button" className="btn-secondary px-4 py-2" data-testid="camera-ask-no" onClick={() => answerCamera('stayed')}>
            Not now
          </button>
        </div>
      </div>
    </div>
  ) : null;

  const unmuteAskEl = !isTeacher && unmuteAsk ? (

        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/50 px-4" role="presentation">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="unmute-ask-title"
            data-testid="unmute-ask"
            className="w-full max-w-sm rounded-2xl border border-white/15 bg-ink-900 p-5 text-center shadow-2xl"
          >
            <p id="unmute-ask-title" className="text-base font-semibold text-white">
              {ASK_TITLE}
            </p>
            <p className="mt-1 text-sm text-slate-300">Your microphone stays off unless you choose Unmute.</p>
            <div className="mt-4 flex justify-center gap-3">
              <button
                type="button"
                className="btn-primary px-4 py-2"
                data-testid="unmute-ask-yes"
                onClick={() => {
                  // In the tap itself, so the browser can show its permission prompt.
                  if (effectiveMuted && !micLockedNoTeacher) {
                    primeVoiceAudio(false);
                    pendingUnmuteRef.current = Date.now();
                    refresh();
                  } else if (!micOn) controlsProps.onToggleMic();
                  const perms = (navigator as Navigator & { permissions?: Permissions }).permissions;
                  void (perms?.query({ name: 'microphone' as PermissionName }) ?? Promise.resolve(null))
                    .catch(() => null)
                    .then((st) => answerUnmute(st?.state === 'denied' ? 'blocked' : 'unmuted'));
                }}
              >
                Unmute
              </button>
              <button type="button" className="btn-secondary px-4 py-2" data-testid="unmute-ask-no" onClick={() => answerUnmute('stayed')}>
                Stay muted
              </button>
            </div>
          </div>
        </div>
  ) : null;

  // Staff meeting co-presenter's roster (Dec 11 Part 5): mics, remove and
  // passing the role on; the teacher's pin, hands, pen and spotlight are not theirs.
  const coRosterEl = isCo ? (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex shrink-0 items-center gap-2 rounded-lg border border-brand-400/30 bg-brand-500/10 px-2 py-1.5 text-xs text-slate-100" data-testid="co-presenter-bar">
        <span className="flex-1">You are the co-presenter. You can share your screen, run mics and remove people.</span>
        <button type="button" className="rounded px-1.5 py-0.5 font-semibold text-amber-200 hover:underline" data-testid="co-step-down" onClick={() => void chooseCoPresenter(null)}>
          Step down
        </button>
      </div>
      <div className="min-h-0 flex-1">
        <TeacherRoster
          students={rosterStudents}
          micLiveIds={micLive}
          reconnectingIds={reconnectingIds}
          micLimit={state?.micLimit ?? 0}
          micQueue={[]}
          spotlights={[]}
          wbOpen={false}
          onMuteAll={() => void muteAllStudents()}
          onMute={(id, muted) => muteStudent(id, muted)}
          onUnlockAsk={(id) => void unlockAndAsk(id)}
          onAskUnmute={(id) => void askUnmute(id)}
          askingIds={askingIds}
          onRemove={(id) => removeStudent(id)}
          micRule={state?.micRule}
          onMicRule={(rule) => void setMicRule(rule)}
          coPresenterId={state?.coPresenterId ?? null}
          onCoPresenter={(id) => void chooseCoPresenter(id)}
          selfId={state?.me?.id ?? null}
        />
      </div>
    </div>
  ) : null;

  // —— Student path: always fullscreen stage + floating teacher cam + float chrome ——
  if (!isTeacher) {
    // teacherLive === false: the teacher's media connection is gone (dropped
    // mid-share, closed the tab). Redis may still say stage=screen until the
    // teacher returns, so do not show a stale "Teacher screen" stage.
    const teacherGone = teacherLive === false;
    const teacherHere = teacherIdentities.length > 0 && !teacherGone;
    const showTeacherScreen = effectiveStage === 'screen' && !teacherGone;
    // Nothing shared: the teacher's camera fills the stage (unless the student
    // minimised videos to save data or space).
    const teacherOnStage = teacherHere && !showTeacherScreen && !state?.whiteboard && studentVideoMode !== 'min';
    const fsGate = fullscreenGate({
      status: focus.status,
      everFullscreen: focus.everFullscreen,
      iphone: focus.iphone,
    });
    const covered = fsGate === 'block';
    const fsText = fullscreenGateText({ status: focus.status, everFullscreen: focus.everFullscreen });
    const badge = w(showTeacherScreen ? 'Teacher screen' : teacherHere ? 'Teacher is in the room' : 'Waiting for teacher…');
    // Staff meeting (Dec 11 Part 6): everyone sees everyone. The gallery fills
    // the stage while nothing is shared, and floats while something is.
    const meeting = !!state?.staffMeeting;
    const meetingFill = meeting && !covered && !showTeacherScreen && !state?.whiteboard && !coSharing && studentVideoMode !== 'min';
    const meetingFloat = meeting && !covered && !meetingFill && studentVideoMode !== 'min';
    const phoneView = Math.min(viewport.w, viewport.h) < 500;

    return withDrawing(
      <main className="stage-fullscreen">
        <SelectivePublisher
          isTeacher={false}
          canPublishVideo={effectiveCanPublish || !!state?.me?.spotlighted}
          camWanted={effectiveCamWanted(state?.me) || (!state?.me && effectiveCanPublish)}
          mutedByTeacher={effectiveMuted || micLockedNoTeacher}
          camDesired={camOn}
          camDeviceNeeded={camDeviceNeeded}
          micDesired={micOn}
          localCamStream={localCamStream}
          setLocalCamStream={setLocalCamStream}
          onCameraIssue={(issue) => {
            reportMediaBlock(issue);
            setCamIssue(issue);
          }}
          onMicIssue={(issue) => {
            reportMediaBlock(issue);
            setMicIssue(issue);
          }}
          camRetryTick={camRetryTick}
          micRetryTick={micRetryTick}
          presenterQuality={isCo}
        />
        <TeacherHold teacherIdentities={teacherIdentities} frameWanted={showTeacherScreen || teacherOnStage || meetingFill} />
        <StudentMediaPrivacy
          teacherIdentities={teacherIdentities}
          studentIdentities={studentIdentities}
          spotlightIdentities={(state?.spotlights ?? []).map((s) => s.identity)}
          observerIdentities={state?.observerIdentities}
          allowTeacherCam={state?.me?.camForTeacher ?? true}
          spotlightCamWanted={spotlightVideoOn}
          openToAll={isCo || meeting}
          galleryCamIdentities={meeting ? galleryShown : undefined}
        />
        {camPick && (
        <CameraPicker
          options={camPick}
          onCancel={() => setCamPick(null)}
          onPick={(c) => {
            setCamPick(null);
            setCameraChoice(c);
            turnCameraOn();
          }}
        />
      )}
      <RoomAudioRenderer />
      <AudioRouting isTeacher={isTeacher} />
        <ClassAudioUnlock />
        <StudentTeacherMicPrivacy on={!!state?.teacherMicPrivate} />

        {/* Status and class details: one row in the lower-left corner (Nov 22).
            The controls are on the right edge (or a bottom row on a portrait
            phone, which this row clears via --student-controls-h). Class
            details hide under the fullscreen cover, same as the video float. */}
        <div className="stage-bottom-left" data-testid="student-status-corner">
          <div className="stage-fullscreen-badge">{badge}</div>
          {!covered && (
            <ClassInfoButton
              placement="up"
              teacherName={state?.classInfo?.teacherName || state?.teacherName || null}
              teacherGender={state?.classInfo?.teacherGender || state?.teacherGender || null}
              subject={state?.classInfo ? state.classInfo.subject : state?.name || null}
              audience={state?.classInfo?.audience || null}
              scheduledStart={state?.classInfo?.scheduledStart ?? null}
              scheduledEnd={state?.classInfo?.scheduledEnd ?? null}
            />
          )}
        </div>

        <PermissionBanner
          issues={[
            camOn ? camIssue : null,
            micOn || micIssue?.kind === 'denied' ? micIssue : null,
          ].filter((x): x is MediaAccessIssue => !!x)}
          onRetryCamera={retryCamera}
          onRetryMic={retryMic}
          onDismissCamera={() => setCamIssue(null)}
          onDismissMic={() => setMicIssue(null)}
        />

        {/* Left fullscreen or switched away: cover the class (audio keeps
            playing; teacher video and screen are not rendered underneath). */}
        {covered && (
          <button
            type="button"
            onClick={() => void focus.returnToFullscreen()}
            className="fixed inset-0 z-[90] flex flex-col items-center justify-center gap-3 bg-black px-6 text-center text-white"
            aria-label={fsText.label}
          >
            <IconScreen size={36} className="text-brand-300" />
            <span className="font-display text-xl font-semibold">{w(fsText.title)}</span>
            <span className="max-w-sm text-sm text-slate-400">{w(fsText.body)}</span>
          </button>
        )}
        {fsGate === 'hint' && !fsHintOff && (
          <div
            className="fixed left-3 right-3 top-14 z-[70] flex flex-wrap items-center justify-center gap-2 rounded-xl border border-white/15 bg-black/75 px-3 py-2 text-center text-xs text-white"
            role="status"
            data-testid="fullscreen-hint"
          >
            <span className="max-w-sm">{w(fsText.body)}</span>
            <button
              type="button"
              className="rounded-lg bg-white/15 px-3 py-2 font-semibold"
              onClick={() => void focus.returnToFullscreen()}
            >
              {fsText.label}
            </button>
            <button type="button" className="px-2 py-2 text-slate-300" onClick={() => setFsHintOff(true)} aria-label="Dismiss fullscreen hint">
              Dismiss
            </button>
          </div>
        )}

        {/* Small portrait screens (any device): a hint only, never blocks taps or audio.
            Not while the fullscreen hint is up: they sat on top of each other (Dec 7 audit). */}
        {focus.portrait && viewport.w < 640 && showTeacherScreen && !(fsGate === 'hint' && !fsHintOff) && (
          <div className="pointer-events-none fixed inset-x-3 top-[6.5rem] z-[30] rounded-xl border border-white/15 bg-black/70 px-3 py-2 text-center text-xs font-semibold text-white backdrop-blur">
            Rotate your phone to landscape for a bigger view
          </div>
        )}

        <div className="absolute inset-0 z-10">
          {/* YouTube watch together (Dec 6): on top of everything else on the stage. */}
          {ytHeld && !teacherGone && !covered && (
            <YoutubeStage key="yt" held={ytHeld} isTeacher={false} askBeforeLoading={dataSaver === 'audio-only'} />
          )}
          {/* The whiteboard stays mounted under the fullscreen cover (data only, no
              video), so it is there at once when the student re-enters. */}
          {state?.whiteboard && !teacherGone ? (
            <WhiteboardViewer
              identity={state?.me?.livekitIdentity ?? localParticipant.identity}
              canAnnotate={myDrawState === 'drawing' && !!state?.me?.canDraw}
              assetUrl={wbAssetUrl}
              requestSnapshot={() =>
                void roomFetch(code, '/whiteboard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'req' }) })
              }
              sendOps={(ops) =>
                roomFetch(code, '/whiteboard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'ops', ops }) })
              }
              fetchStored={async () => {
                const res = await roomFetch(code, '/whiteboard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'stored' }) });
                const j = res.ok ? ((await res.json().catch(() => null)) as { packets?: unknown } | null) : null;
                return j?.packets ?? [];
              }}
            />
          ) : covered ? null : coSharing ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-ink-950 px-6 text-center text-slate-300" data-testid="co-sharing-card">
              <IconScreen size={32} />
              <p className="max-w-sm text-sm">You are sharing your screen with everyone.</p>
              <Button size="sm" variant="danger" onClick={() => void stopCoShare()}>
                Stop sharing
              </Button>
            </div>
          ) : showTeacherScreen && dataSaver === 'audio-only' ? (
            <SlideSnapshotStage code={code} />
          ) : showTeacherScreen ? (
            <TeacherScreenStage teacherIdentities={teacherIdentities} zoomable drawing={myDrawState === 'drawing'} />
          ) : meetingFill ? (
            <MeetingGallery
              mode="fill"
              teacherIdentities={teacherIdentities}
              selfStream={localCamStream}
              camOn={camOn}
              phone={phoneView}
              onShown={onGalleryShown}
            />
          ) : teacherOnStage ? (
            <TeacherStageCamera
              teacherIdentities={teacherIdentities}
              fallback="Their screen will fill this view when they share it."
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-ink-950 px-6 text-center text-slate-400">
              <IconVideo size={32} />
              <p className="max-w-sm text-sm">
                {w(
                  teacherHere
                    ? 'Your teacher is here. Their screen will fill this view when they share it.'
                    : 'Waiting for teacher…'
                )}
              </p>
            </div>
          )}
        </div>

        {/* Teacher video hidden: receive no teacher camera at all. */}
        {covered && <TeacherMediaDemand teacherIdentities={teacherIdentities} mode={dataSaver} camPaneMinimized />}
        {/* The one student video float (teacher, screen share and whiteboard). */}
        {(meetingFill || meetingFloat) && (
          <TeacherMediaDemand teacherIdentities={teacherIdentities} mode={dataSaver} camPaneMinimized={false} />
        )}
        {meetingFloat && (
          <MeetingGallery
            mode="float"
            teacherIdentities={teacherIdentities}
            selfStream={localCamStream}
            camOn={camOn}
            phone={phoneView}
            onShown={onGalleryShown}
          />
        )}
        {!covered && !meetingFill && !meetingFloat && (
          <TeacherCameraFloat
            teacherIdentities={teacherIdentities}
            roomCode={code}
            selfName={displayName}
            selfStream={localCamStream}
            camOn={camOn}
            mode={studentVideoMode}
            teacherOnStage={teacherOnStage}
          />
        )}
        {!covered && (state?.spotlights ?? []).some((s) => s.identity !== state?.me?.livekitIdentity) && (
          <SpotlightFloat
            people={(state?.spotlights ?? []).filter((s) => s.identity !== state?.me?.livekitIdentity)}
            videoOff={!spotlightVideoOn}
          />
        )}

        {/* Student controls: a vertical panel on the right edge, on every device. */}
        <div
          ref={studentControlsRef}
          className="stage-float-chrome is-rail"
          data-float-bound={viewport.w <= 700 && viewport.h > viewport.w ? 'bottom' : 'right'}
        >
          <Controls
            {...controlsProps}
            variant="float"
            layout="rail"
            onToggleChat={() => {
              setChatOpen((v) => !v);
            }}
            chatOpen={chatOpen}
            chatUnread={chatUnread}
            onToggleRoster={isCo ? () => setRosterOpen((v) => !v) : undefined}
            rosterOpen={rosterOpen}
          />
        </div>

        {isCo && (
          <FloatingPanel
            title="Roster"
            storageKey="co_presenter_roster"
            open={rosterOpen}
            coverBars
            onClose={() => setRosterOpen(false)}
            width={420}
            height={460}
            resizable
            minWidth={300}
            minHeight={220}
            defaultPos={() => ({ x: Math.max(8, window.innerWidth - 500), y: 72 })}
          >
            {coRosterEl}
          </FloatingPanel>
        )}
        {(coNotice || (isCo && hudNotice)) && (
          <div role="status" data-testid="co-notice" className="teacher-banner">
            <span className="flex-1">{w(coNotice || hudNotice)}</span>
            <button
              type="button"
              className="rounded px-1.5 py-0.5 font-semibold text-amber-200 hover:underline"
              onClick={() => {
                setCoNotice('');
                setHudNotice('');
              }}
            >
              Dismiss
            </button>
          </div>
        )}

        <FloatingPanel
          title="Chat"
          storageKey="student_chat_v3"
          open={chatOpen}
          onClose={() => setChatOpen(false)}
          // Dec 1: students resize their chat too, and it may cover the
          // control bar (its close button gives the bar back).
          resizable
          minWidth={240}
          minHeight={200}
          coverBars
          width={studentChatBox(viewport.w, viewport.h).width}
          height={studentChatBox(viewport.w, viewport.h).height}
          defaultPos={() => {
            const box = studentChatBox(window.innerWidth, window.innerHeight);
            return { x: box.x, y: box.y };
          }}
          badge={
            chatUnread > 0 ? (
              <span className="rounded-full bg-brand-500 px-1.5 text-[9px] font-bold text-white">
                {chatUnread > 9 ? '9+' : chatUnread}
              </span>
            ) : null
          }
        >
          <ChatView focusSeq={chatFocusSeq}
            thread={chatThread}
            isTeacher={false}
            myParticipantId={myParticipantId}
            students={chatStudents}
            compact={compactViewport(viewport.w, viewport.h)}
            meetingTargets={meetingChatTargets}
            meetingTo={meetingChatTo}
            onMeetingToChange={setMeetingChatTo}
          />
        </FloatingPanel>
        {unmuteAskEl}
        {cameraAskEl}
      </main>
    );
  }

  /** Teacher (i): class details on hover / tap, replacing the header (Nov 25). */
  const teacherInfoEl = (placement: 'left' | 'up') => {
    const slots = teacherSlots;
    const v = videosShown(shownVisibles.length, slots);
    const live = [
      'Live',
      stageMode === 'screen' ? 'stage: screen' : null,
      focusAlertCount > 0 ? `${focusAlertCount} not in fullscreen` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    return (
      <ClassInfoButton
        hover
        compact
        placement={placement}
        subject={state?.classInfo ? state.classInfo.subject : state?.name || null}
        audience={state?.classInfo?.audience || null}
        scheduledStart={state?.classInfo?.scheduledStart ?? null}
        scheduledEnd={state?.classInfo?.scheduledEnd ?? null}
        extra={[
          { k: w('Class code'), v: code },
          { k: 'Videos shown', v: `${v.shown}/${v.total}` },
          { k: w('Students'), v: `${studentCount}` },
          { k: 'Status', v: live },
        ]}
      />
    );
  };

  const teacherRosterEl = (
    <TeacherRoster
      students={rosterStudents}
      micLiveIds={micLive}
      reconnectingIds={reconnectingIds}
      micLimit={state?.micLimit ?? 0}
      micQueue={state?.micQueue ?? []}
      spotlights={state?.spotlights ?? []}
      wbOpen={wbOpen}
      onMuteAll={() => void muteAllStudents()}
      onMute={(id, muted) => muteStudent(id, muted)}
      onUnlockAsk={(id) => void unlockAndAsk(id)}
      onAskUnmute={(id) => void askUnmute(id)}
      askingIds={askingIds}
      onPin={(id, on) => togglePin(id, on)}
      onLowerHand={(id) => lowerHand(id)}
      onAllowDrawing={(id) => allowDrawing(id)}
      onRevokeDrawing={(id) => revokeDrawing(id)}
      onSpotlight={(id, on) => setSpotlight(id, on)}
      onRemove={(id) => removeStudent(id)}
      micRule={state?.micRule}
      onMicRule={(rule) => void setMicRule(rule)}
      coPresenterId={state?.staffMeeting ? (state?.coPresenterId ?? null) : undefined}
      onCoPresenter={state?.staffMeeting ? (id) => void chooseCoPresenter(id) : undefined}
    />
  );


  const shareHudEl = (over: Partial<TeacherShareHudProps>) => (
          <TeacherShareHud
            videoMode={videoMode}
            onVideoModeChange={setVideoMode}
            focusAlertCount={focusAlertCount}
            spotlightCount={(state?.spotlights ?? []).length}
            host={shareMount}
            hostWindow={shareWindow}
            inline={!shareMount}
            admitted={(state?.admitted ?? []).filter((p) => {
              if (p.role !== 'STUDENT') return true;
              return !isRosterDropped(p.livekitIdentity, droppedStudents, Date.now());
            }).map((p) => ({
              ...p,
              micLive: micLive.has(p.livekitIdentity),
              reconnecting: !!p.reconnecting || reconnectingIds.has(p.livekitIdentity),
            }))}
            teacherMicOn={micOn && !effectiveMuted}
            teacherMicBlocked={micBlocked && !effectiveMuted}
            teacherCamBlocked={camBlocked}
            onToggleTeacherMic={() => {
              if (micBlocked) return retryMic();
              if (!micOn) {
                primeVoiceAudio(true);
                setMicIssue(null);
                setMicRetryTick((t) => t + 1);
              } else {
                setMicIssue(null);
              }
              setMicOn((v) => !v);
            }}
            teacherCamOn={camOn}
            onToggleTeacherCam={() => {
              if (camBlocked) return retryCamera();
              if (!camOn) {
                setCamIssue(null);
                setCamRetryTick((t) => t + 1);
              } else {
                setCamIssue(null);
              }
              setCamOn((v) => !v);
            }}
            videosOpen={shareVideosOn}
            onToggleVideos={() => setShareVideosOn((v) => !v)}
            onVideosHost={onHudVideosHost}
            roster={teacherRosterEl}
            onStopSharing={() => void toggleScreen()}
            chatUnread={chatUnread}
            onChatOpenChange={setHudChatOpen}
            chat={
              <ChatView focusSeq={isTeacher ? chatFocusSeq : 0}
                thread={chatThread}
                isTeacher
                myParticipantId={myParticipantId}
                students={chatStudents}
                to={chatTo}
                onToChange={setChatTo}
                raisedHands={raisedHands}
                onLowerHand={(id) => void lowerHand(id)}
              />
            }
            notice={hudNotice || undefined}
            toolbarTitle={maskFallback === 'position' ? MONITOR_POSITION_HINT : undefined}
            {...over}
          />
  );

  return withDrawing(
    <main
      className="h-dvh-safe max-h-dvh-safe flex flex-col overflow-hidden bg-surface-0/40"
      // Right inset for fixed toasts / banners: clear of the whiteboard meeting bar (Nov 25).
      style={{ ['--wb-bar-right' as string]: wbOpen ? `${MEETING_BAR_PX}px` : '0px' }}
    >
      <h1 className="sr-only">{state?.name || 'Classroom'}</h1>
      <SelectivePublisher
        isTeacher
        canPublishVideo={effectiveCanPublish}
        mutedByTeacher={effectiveMuted}
        camDesired={camOn}
        micDesired={micOn}
        localCamStream={localCamStream}
        setLocalCamStream={setLocalCamStream}
        onCameraIssue={(issue) => {
          reportMediaBlock(issue);
          setCamIssue(issue);
          if (issue && screenOn) setHudNotice(`${issue.title}: ${issue.hint}`);
        }}
        onMicIssue={(issue) => {
          reportMediaBlock(issue);
          setMicIssue(issue);
          if (issue && screenOn) setHudNotice(`${issue.title}: ${issue.hint}`);
        }}
        camRetryTick={camRetryTick}
        micRetryTick={micRetryTick}
      />
      {camPick && (
        <CameraPicker
          options={camPick}
          onCancel={() => setCamPick(null)}
          onPick={(c) => {
            setCamPick(null);
            setCameraChoice(c);
            turnCameraOn();
          }}
        />
      )}
      <RoomAudioRenderer />
      <AudioRouting isTeacher={isTeacher} />
      <ClassAudioUnlock />
      {/* A school admin talking in the class (Dec 6, #115). */}
      <StaffTalkTeacher talk={staffTalk} staffObservers={state?.staffObservers} micOn={micOn} setMicOn={setMicOn} />
      {(state?.spotlights ?? []).length > 0 && (
        <SpotlightFloat
          people={state?.spotlights ?? []}
          isHidden={(identity) => videoHidden(identity, { dropped: droppedStudents, now: Date.now(), liveRoster })}
        />
      )}
      {ytDialog && isTeacher && (
        <YoutubeStartDialog
          onClose={() => setYtDialog(false)}
          onStart={async (url) => {
            const err = await ytPost({ action: 'start', url });
            if (!err) refresh();
            return err;
          }}
        />
      )}
      {wbOpen && (
        <WhiteboardHost
          code={code}
          identity={localParticipant.identity}
          classSessionId={state?.classInfo?.classSessionId ?? null}
          onClose={() => setWbOpen(false)}
          stopRef={wbStopRef}
        />
      )}

      {/* Top bar */}
      {/* Above every floating panel (z-60 > floats 34–55) and marked as the top
          bound, so panels are clamped below it and never cover the hands bar. */}
      {/* Teacher whiteboard (Nov 26): raised hands and notices float at the
          bottom right instead of sitting above the board, so the writing area
          never jumps up or down while the teacher writes. */}
      <div
        data-whiteboard-chrome
        data-float-bound={isTeacher && wbOpen ? undefined : 'top'}
        data-wb-notices={isTeacher && wbOpen ? 'float' : undefined}
        className={isTeacher && wbOpen ? 'wb-notice-stack' : 'relative z-[60] shrink-0'}
        style={isTeacher && wbOpen ? { right: MEETING_BAR_PX + 26 } : undefined}
      >
      {/* Teacher (Nov 25): no title/badges block, so the whiteboard gets the
          height. Class details live in the (i) button (meeting bar / dock);
          the header only appears for the raised-hands bar. */}
      {(!isTeacher || raisedHands.length > 0) && (
      <header
        className={cn(
          'relative z-[60] flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-white/[0.06] bg-surface-1/95 backdrop-blur-xl',
          isTeacher ? 'px-2 py-1' : 'px-3 py-2 sm:px-4 sm:py-2.5'
        )}
        data-testid="classroom-header"
      >
        {isTeacher && raisedHands.length > 0 && (
          <RaisedHandsBar
            hands={raisedHands}
            mutedIds={mutedStudentIds}
            onLetSpeak={(id) => void letSpeak(id)}
            onLower={(id) => void lowerHand(id)}
            onOpenRoster={screenOn ? undefined : openRoster}
          />
        )}
        {!isTeacher && (
        <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={isTeacher ? 'brand' : 'neutral'}>
                {w(isTeacher ? 'Teacher' : 'Student')}
              </Badge>
              <Badge tone="success" pulse>
                Live
              </Badge>
              {isTeacher && stageMode === 'screen' && (
                <Badge tone="neutral">Stage · Screen</Badge>
              )}
              {isTeacher && focusAlertCount > 0 && (
                <Badge tone="warning" className="whitespace-nowrap">
                  {focusAlertCount} not in fullscreen
                </Badge>
              )}
            </div>
            <h1 className="mt-0.5 truncate font-display text-base font-semibold tracking-tight sm:text-xl [@media(max-height:480px)]:text-sm">
              {state?.name || 'Classroom'}
            </h1>
            <p className="truncate text-2xs text-slate-400 sm:text-xs [@media(max-height:480px)]:hidden">
              Code <span className="font-mono text-brand-300">{code}</span>
              {isTeacher ? (
                <>
                  {' · '}
                  <span title="Tiles in the Class panel, including you (the 2 / 4 / 6 buttons use the same count)">
                    {(() => {
                      const slots =
                        teacherSlots;
                      const v = videosShown(shownVisibles.length, slots);
                      return `${v.shown}/${v.total} videos shown`;
                    })()}
                  </span>
                  {' · '}
                  {studentCount} student{studentCount === 1 ? '' : 's'}
                </>
              ) : (
                <>
                  {' · '}
                  <span className="text-emerald-300">Live</span>
                </>
              )}
            </p>
          </div>
        )}
      </header>
      )}

      {isTeacher && takeoverToast && (
        <div className="teacher-toast" role="status" data-testid="takeover-toast">
          <span className="flex-1">{takeoverToast}</span>
          <button type="button" className="text-xs text-slate-400 hover:text-white" onClick={() => setTakeoverToast(null)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}
      {isTeacher && positionToast && (
        <div className="teacher-toast teacher-toast-left" role="status" data-testid="share-position-toast">
          <span className="flex-1">{MONITOR_POSITION_HINT}</span>
          <button
            type="button"
            className="text-xs text-slate-400 hover:text-white"
            aria-label="Dismiss"
            onClick={() => {
              try {
                localStorage.setItem(SHARE_POSITION_NOTICE_KEY, '1');
              } catch {
                /* private mode */
              }
              setPositionToast(false);
            }}
          >
            ✕
          </button>
        </div>
      )}
      {/* While sharing, the share controls show this notice themselves; a
          second banner here covered the in-tab share dock and ate its clicks. */}
      {isTeacher && coShare && (
        // Staff meeting (Dec 11 Part 5): one share at a time; the presenter can stop it.
        <div role="status" data-testid="co-share-bar" className="teacher-banner">
          <span className="flex-1">{coShare.name} is sharing their screen.</span>
          <button
            type="button"
            className="rounded px-1.5 py-0.5 font-semibold text-amber-200 hover:underline"
            data-testid="co-share-stop"
            onClick={() => void stopCoPresenterShare()}
          >
            Stop their share
          </button>
        </div>
      )}
      {hudNotice && isTeacher && !hudOpen && !(screenOn && !wbOpen) && (
        <div
          role="status"
          data-testid="teacher-notice"
          className="teacher-banner"
        >
          <span className="flex-1">{w(hudNotice)}</span>
          <button
            type="button"
            className="rounded px-1.5 py-0.5 font-semibold text-amber-200 hover:underline"
            onClick={() => setHudNotice('')}
          >
            Dismiss
          </button>
        </div>
      )}

      <PermissionBanner
        issues={[
          camOn ? camIssue : null,
          micOn ? micIssue : null,
        ].filter((x): x is MediaAccessIssue => !!x)}
        onRetryCamera={retryCamera}
        onRetryMic={retryMic}
        onDismissCamera={() => setCamIssue(null)}
        onDismissMic={() => setMicIssue(null)}
      />

      </div>
      {/* Main stage — screen share fills the middle when active */}
      <div
        ref={stageWrapRef}
        className="relative min-h-0 flex-1 overflow-hidden"
        // Not sharing: reserve the docked panel's room here (the share stage is
        // absolutely positioned, so it pads its inner box instead, below).
        style={
          isTeacher && !shareLayout
            ? { paddingLeft: dockSpace.left, paddingTop: dockSpace.top }
            : undefined
        }
      >
          {isTeacher && ytHeld && (
            <YoutubeStage
              key="yt"
              held={ytHeld}
              isTeacher
              compact={ytCompact}
              onToggleCompact={() => setYtCompact((v) => !v)}
              onStop={stopYoutube}
              onSync={(s) => void ytPost({ action: 'sync', ...s })}
            />
          )}
          <section
            className={
              screenOn || stageMode === 'screen'
                ? 'stage-fill-middle bg-ink-950'
                : 'h-full min-h-0 overflow-y-auto p-3 sm:p-4'
            }
          >
            <div
              className={
                screenOn || stageMode === 'screen'
                  ? 'flex h-full min-h-0 flex-col bg-ink-950'
                  : 'flex min-h-0 flex-col gap-3 pb-2'
              }
              style={
                shareLayout
                  ? { paddingLeft: dockSpace.left, paddingTop: dockSpace.top }
                  : undefined
              }
            >
              <ParticipantGrid
                visibleIdentities={shownVisibles}
                hiddenIdentities={hiddenVideoList}
                isTeacher={isTeacher}
                teacherIdentities={teacherIdentities}
                localShareSurface={shareSurface}
                onStopShare={() => void toggleScreen()}
                onShareScreen={isTeacher && canShareScreen() ? controlsProps.onToggleScreen : undefined}
                onPrepareShare={() => {
                  if (!screenOn && canShareScreen()) preopenShareControls();
                }}
                onOpenWhiteboard={isTeacher ? controlsProps.onToggleWhiteboard : undefined}
                entireShareInfo={{
                  freeze: shareFreeze,
                  controlsInTab: !shareMount,
                  hands: raisedHands.length,
                }}
                localPreview={
                  <LocalPreview
                    stream={localCamStream}
                    label={displayName}
                    inSample={effectiveCanPublish}
                    showMayBeVisible={isTeacher}
                    hideSampleStatus={!isTeacher}
                    isTeacher={isTeacher}
                  />
                }
              />
            </div>
          </section>

        <FloatingPanel
          title="Roster"
          storageKey="teacher_roster"
          open={rosterOpen && !screenOn}
          coverBars
          onClose={() => setRosterOpen(false)}
          // Wide enough for a name plus every row icon (mic, pin, hand, pen,
          // spotlight, remove) without wrapping (Nov 29); the teacher can resize.
          width={480}
          height={500}
          resizable
          minWidth={320}
          minHeight={220}
          defaultPos={() => ({ x: Math.max(8, window.innerWidth - 500), y: 72 })}
          // Dec 6 (#125): free over the whole screen, whiteboard toolbars included.
        >
          {teacherRosterEl}
        </FloatingPanel>

        <FloatingPanel
          title="Chat"
          storageKey="teacher_chat"
          open={chatOpen && !screenOn}
          coverBars
          onClose={() => setChatOpen(false)}
          width={320}
          height={420}
          resizable
          minWidth={280}
          minHeight={240}
          defaultPos={() => ({
            x: Math.max(8, window.innerWidth - 340),
            // Whiteboard: near the top, not at the bottom of a tall tablet screen.
            y: wbOpen ? 72 : Math.max(8, window.innerHeight - 540),
          })}
          // Dec 6 (#125): free over the whole screen, whiteboard toolbars included.
          badge={
            chatUnread > 0 || raisedHands.length > 0 ? (
              <span className="inline-flex items-center gap-1">
                {raisedHands.length > 0 && (
                  <span
                    className="inline-flex items-center gap-0.5 rounded-full bg-amber-500 px-1.5 text-[9px] font-bold text-white"
                    title={`${raisedHands.length} raised ${raisedHands.length === 1 ? 'hand' : 'hands'}`}
                  >
                    <IconHand size={9} />
                    {raisedHands.length}
                  </span>
                )}
                {chatUnread > 0 && (
                  <span className="rounded-full bg-brand-500 px-1.5 text-[9px] font-bold text-white">
                    {chatUnread > 9 ? '9+' : chatUnread}
                  </span>
                )}
              </span>
            ) : null
          }
        >
          <ChatView focusSeq={isTeacher ? chatFocusSeq : 0}
            thread={chatThread}
            isTeacher
            myParticipantId={myParticipantId}
            students={chatStudents}
            to={chatTo}
            onToChange={setChatTo}
            raisedHands={raisedHands}
            onLowerHand={(id) => void lowerHand(id)}
          />
        </FloatingPanel>
      </div>

      {/* Whiteboard mode: the student video float stays above the board (z 96 > 95). */}
      <div style={wbOpen ? { position: 'relative', zIndex: 96 } : undefined}>
      <TeacherPeersFloat
        roomCode={code}
        teacherIdentities={teacherIdentities}
        visibleIdentities={shownVisibles}
        droppedStudents={droppedStudents}
        liveRoster={liveRoster}
        keepIdentities={speakers.map((s) => s.identity)}
        handIdentities={rosterStudents.filter((p) => p.handRaised).map((p) => p.livekitIdentity)}
        firstIdentities={state?.staffMeeting ? rosterStudents.filter((p) => p.id === state?.coPresenterId).map((p) => p.livekitIdentity) : undefined}
        // Camera-off people fill the free tiles by name (staff meetings since
        // Dec 11; classes since Dec 14, paged in the panel).
        afterIdentities={naturalSortBy(rosterStudents.filter((p) => !p.camOn), (p) => p.displayName).map((p) => p.livekitIdentity)}
        spotlightIdentities={(state?.spotlights ?? [])
          .map((s) => s.identity)
          .filter((id) => !videoHidden(id, { dropped: droppedStudents, now: Date.now(), liveRoster }))}
        selfName={displayName}
        selfStream={localCamStream}
        fill={!videoOverlay}
        slots={overlaySlots}
        onCycleSlots={() => setOverlaySlots((n) => nextOverlaySlots(n))}
        onClose={hudVideos ? undefined : closeVideoWindow}
        videoPage={state?.videoPage ?? null}
        onVideoPage={(delta) => void turnVideoPage(delta)}
        // Whiteboard: floating, draggable panel like share mode — the board
        // keeps full width instead of docking videos in a right-hand column.
        dock={videoOverlay ? null : dockArea}
        minLeft={wbOpen ? WB_TOOL_CLEAR_PX : 0}
        // During a share only ONE videos panel (Dec 1): the Videos panel of the
        // share window when it floats; the in-tab panel only with the in-tab dock.
        videosHidden={(wbOpen && !wbVideosOn) || (screenOn && !wbOpen && (shareMount ? !hudVideos : !shareVideosOn))}
        embedHost={screenOn && !wbOpen && hudVideos ? hudVideos.el : null}
        embedBox={screenOn && !wbOpen && hudVideos ? hudVideos.box : null}
        whiteboard={wbOpen}
        sharing={shareLayout}
        onDockSpace={onDockSpace}
        focusAlerts={focusByIdentity}
        pinnedIdentities={pinnedIdentities}
        onShownChange={reportVideoPanel}
        onTogglePin={(identity, on) => {
          const id = participantIdByIdentity.get(identity);
          if (id) void togglePin(id, on);
        }}
      />
      </div>

      {/* Share controls: in the floating window for window/tab captures; in
          this tab (draggable dock) for entire-screen captures or when no
          window could be opened. Never both. Hidden while the whiteboard
          meeting bar is up. */}
      {isTeacher && screenOn && !wbOpen && (
        <ShareHudSlot
          floating={!!shareMount}
          compact={hudCompact}
          popOut={
            shareControlsPlacement(shareSurface) === 'inline' && !maskActive
              ? undefined
              : () => reopenShareControls()
          }
          hint={
            shareControlsPlacement(shareSurface) === 'inline' && !maskActive
              ? inlineShareDockHint(maskFallback, {
                  share: MONITOR_SHARE_HINT,
                  screens: MONITOR_SCREENS_HINT,
                  unsafe: MONITOR_UNSAFE_HINT,
                })
              : undefined
          }
          title={maskFallback === 'position' ? MONITOR_POSITION_HINT : undefined}
          action={
            maskFallback === 'screens' ? (
              <button type="button" className="share-inline-btn" onClick={() => void requestScreenDetails()}>
                Allow
              </button>
            ) : undefined
          }
          avoidLeft={0}
        >
          {shareHudEl({})}
        </ShareHudSlot>
      )}

      {isTeacher && wbOpen && (
        <WhiteboardMeetingBar
          micOn={micOn && !effectiveMuted}
          micBlocked={micBlocked && !effectiveMuted}
          camBlocked={camBlocked}
          onToggleMic={() => {
            if (micBlocked) return retryMic();
            if (!micOn) {
              primeVoiceAudio(isTeacher);
              setMicIssue(null);
              setMicRetryTick((t) => t + 1);
            } else {
              setMicIssue(null);
            }
            setMicOn((v) => !v);
          }}
          camOn={camOn}
          onToggleCam={() => toggleCameraWithChoice()}
          chatUnread={chatUnread}
          chatOpen={chatOpen}
          onToggleChat={() => setChatOpen((v) => !v)}
          hands={raisedHands.length}
          focusAlerts={focusAlertCount}
          rosterOpen={rosterOpen}
          onToggleRoster={() => setRosterOpen((v) => !v)}
          info={teacherInfoEl('left')}
          videosOn={wbVideosOn}
          onToggleVideos={() => setWbVideosOn((v) => !v)}
          onStopWhiteboard={stopWhiteboard}
          onPauseWhiteboard={() => {
            // Students stop seeing it; this tab keeps the board for this class.
            setWbPaused(true);
            closeWhiteboard();
          }}
        />
      )}

      {/* Bottom dock — hidden while the whiteboard meeting bar owns these actions. */}
      {!wbOpen && (
      <footer data-float-bound="bottom" data-testid="teacher-dock" className="relative z-[80] flex shrink-0 items-center gap-2 border-t border-white/[0.06] bg-surface-1/90 px-3 py-2.5 backdrop-blur-xl sm:px-4">
        {screenOn && (
          // While sharing (Dec 3) the class is run from the share toolbar: this
          // toolbar is covered (the share card above keeps Stop sharing).
          <div
            className="absolute inset-0 z-10 flex items-center justify-center gap-3 bg-surface-1/95 px-3 text-sm text-slate-200 backdrop-blur"
            data-testid="dock-sharing-lock"
            role="status"
          >
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" aria-hidden />
              You&apos;re sharing. Use the share toolbar to run the class.
            </span>
          </div>
        )}
        <div className="shrink-0">{teacherInfoEl('up')}</div>
        <div className="min-w-0 flex-1">
        <Controls
          {...controlsProps}
          onPrepareScreenShare={() => {
            if (!screenOn && canShareScreen()) preopenShareControls();
          }}
          onEnd={endClass}
          onMuteAll={() => muteAllStudents()}
          onToggleChat={screenOn ? undefined : toggleChat}
          chatOpen={chatOpen}
          chatUnread={chatUnread}
          onToggleRoster={screenOn ? undefined : toggleRoster}
          rosterOpen={rosterOpen}
          handsCount={raisedHands.length}
          spotlightCount={(state?.spotlights ?? []).length}
        />
        </div>
      </footer>
      )}
      {fullAsk && (
        // Dec 1: when the teacher starts or enters a class (browsers need this
        // click to go full screen). Dec 14: once per class in this tab.
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="full-ask-title"
            data-testid="fullscreen-ask"
            className="w-full max-w-sm rounded-2xl border border-white/10 bg-surface-1 p-6 text-center shadow-lift"
          >
            <p id="full-ask-title" className="font-display text-lg font-semibold">
              {w('Start the class in full screen?')}
            </p>
            <p className="mt-1 text-sm text-slate-400">More room for videos and the whiteboard. Press Esc to leave full screen.</p>
            <div className="mt-5 flex justify-center gap-3">
              <Button
                variant="primary"
                data-testid="fullscreen-ask-yes"
                onClick={() => {
                  setFullAsk(false);
                  void enterFullscreen();
                }}
              >
                Full screen
              </Button>
              <Button variant="secondary" data-testid="fullscreen-ask-no" onClick={() => setFullAsk(false)}>
                Not now
              </Button>
            </div>
          </div>
        </div>
      )}
      {endAsk && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="end-class-title"
            data-testid="end-class-confirm"
            className="w-full max-w-sm rounded-2xl border border-white/10 bg-surface-1 p-6 text-center shadow-lift"
          >
            <p id="end-class-title" className="font-display text-lg font-semibold">
              {w('End class for everyone?')}
            </p>
            <div className="mt-5 flex justify-center gap-3">
              <Button variant="danger" onClick={() => void confirmEndClass()} disabled={endingClass}>
                {w('End class')}
              </Button>
              <Button variant="secondary" onClick={() => { setEndAsk(false); setEndingClass(false); }} disabled={endingClass}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

/**
 * Ask for the Window Management permission (multi-monitor screen positions),
 * from a click. Used before the next whole-screen share.
 */
async function requestScreenDetails() {
  const w = window as unknown as { getScreenDetails?: () => Promise<unknown> };
  try {
    await w.getScreenDetails?.();
  } catch {
    /* denied */
  }
}

/** Raised hands in the header: give the first student the floor, or lower the hand. */
function RaisedHandsBar({
  hands,
  mutedIds,
  onLetSpeak,
  onLower,
  onOpenRoster,
}: {
  hands: Array<{ id: string; displayName: string } & RosterInfo>;
  mutedIds: Set<string>;
  onLetSpeak: (id: string) => void;
  onLower: (id: string) => void;
  onOpenRoster?: () => void;
}) {
  const first = hands[0];
  if (!first) return null;
  const n = hands.length;
  return (
    <div className="raised-hands-toast order-first" role="status" aria-live="polite" data-testid="raised-hands-toast" aria-label="Raised hands">
      <IconHand size={14} className="shrink-0 text-violet-200" />
      <span className="min-w-0 flex-1 truncate font-semibold">
        {n === 1 ? `${first.displayName} raised a hand` : `${n} hands raised · ${compactPersonLabel(first, hands)} first`}
      </span>
      {mutedIds.has(first.id) && (
        <Button variant="secondary" size="sm" onClick={() => onLetSpeak(first.id)} title={`Unmute ${first.displayName} and lower the hand`}>
          Let {compactPersonLabel(first, hands)} speak
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={() => onLower(first.id)} aria-label={`Lower hand for ${first.displayName}`}>
        Lower
      </Button>
      {n > 1 && onOpenRoster && (
        <Button variant="ghost" size="sm" onClick={onOpenRoster}>
          All hands
        </Button>
      )}
    </div>
  );
}

/** Floating window → the HUD portals itself; otherwise wrap it in the in-page dock. */
function ShareHudSlot({
  floating,
  compact,
  popOut,
  hint,
  title,
  action,
  avoidLeft = 0,
  children,
}: {
  floating: boolean;
  compact?: boolean;
  popOut?: () => void;
  hint?: string;
  title?: string;
  action?: ReactNode;
  /** While the whiteboard is up, keep the dock clear of the left tool column. */
  avoidLeft?: number;
  children: ReactNode;
}) {
  if (floating) return <>{children}</>;
  return (
    <InlineShareDock onPopOut={popOut} hint={hint} title={title} compact={compact} action={action} avoidLeft={avoidLeft}>
      {children}
    </InlineShareDock>
  );
}

const endProbeCache = new Map<string, ProbeHit<{ httpStatus: number; body: ProbeBody }>>();
const endProbeInflight = new Map<string, Promise<{ httpStatus: number; body: ProbeBody }>>();

export function ClassroomRoom({ code }: { code: string }) {
  const router = useRouter();
  const w = useWords();
  const [tokenData, setTokenData] = useState<TokenPayload | null>(null);
  const [error, setError] = useState('');
  const [classEnded, setClassEnded] = useState(false);
  const [endedByAdmin, setEndedByAdmin] = useState(false);
  /** Student: why the class view stopped for good (static screen, zero requests). */
  const [finished, setFinished] = useState<FinishReason | null>(null);
  const [isTeacher, setIsTeacher] = useState(false);
  /** School-app student (home is /student); null until known. */
  const [schoolStudent, setSchoolStudent] = useState<boolean | null>(null);
  const [displayName, setDisplayName] = useState('You');
  const [canPublishVideo, setCanPublishVideo] = useState(false);
  /**
   * This tab lost the class to another connection:
   * - 'device': LiveKit DUPLICATE_IDENTITY (same account opened the class on
   *   another device or tab). No auto-reconnect, or the two would keep
   *   kicking each other; "Use this device instead" takes it back on purpose.
   * - 'session': this browser's staff session was replaced or revoked.
   * Rendering the notice unmounts LiveKitRoom, which disconnects it.
   */
  /** Part J: start the connection log once we know who this tab is. */
  const logRoleRef = useRef<string | null>(null);
  useEffect(() => {
    if (!tokenData) return;
    const role = isTeacher ? 'teacher' : 'student';
    if (logRoleRef.current === role) return;
    logRoleRef.current = role;
    startClientLog(code, role);
  }, [code, isTeacher, tokenData]);
  useEffect(() => () => stopClientLog(), []);

  const [handoff, setHandoff] = useState<null | 'device' | 'session'>(null);
  const [takingBack, setTakingBack] = useState(false);

  useEffect(() => {
    const onEnded = () => {
      setHandoff('session');
      setTokenData(null);
    };
    window.addEventListener(SESSION_ENDED_EVENT, onEnded);
    return () => window.removeEventListener(SESSION_ENDED_EVENT, onEnded);
  }, []);

  // A share parked for a rejoin (lib/sharePark) has no class to go back to.
  useEffect(() => {
    if (classEnded || finished || error || handoff) dropParkedShare();
  }, [classEnded, finished, error, handoff]);

  /** Remount key: a rejoin builds a brand-new Room (fresh peer connections). */
  const [connKey, setConnKey] = useState(0);
  const [rejoining, setRejoining] = useState(false);
  const rejoinRef = useRef<{ running: boolean; unmounted: boolean }>({ running: false, unmounted: false });
  /** When this tab last (re)built its Room; see isOwnStaleDuplicate. */
  const connectedAtRef = useRef<number | null>(null);
  /** This LiveKitRoom mount reached Connected at least once (a failed first connect is retried). */
  const everConnectedRef = useRef(false);
  /** Consecutive failed first connects (reset on Connected): drives connectRetryDelayMs. */
  const connectFailuresRef = useRef(0);
  /** When the first of the current run of failed connects happened (Part H give-up time). */
  const firstConnectFailAtRef = useRef(0);
  /** Student: connects kept failing for STUDENT_CONNECT_GIVE_UP_MS (Part H, lib/rejoinPolicy stopRetrying). */
  const [cantConnect, setCantConnect] = useState(false);
  useEffect(() => {
    const r = rejoinRef.current;
    r.unmounted = false;
    return () => {
      r.unmounted = true;
    };
  }, []);

  /**
   * Run-4 fix: rejoin after the SFU connection is lost for longer than
   * LiveKit's own reconnect window (e.g. a 30 s network drop). Waits for the
   * network, fetches a fresh token and mounts a new Room, retrying with
   * backoff until it works or the class is over.
   */
  /** Newest token this tab holds; a teacher rejoin reconnects with it (Part G2). */
  const tokenRef = useRef<TokenPayload | null>(null);
  useEffect(() => {
    if (tokenData) tokenRef.current = tokenData;
  }, [tokenData]);
  const tokenCheckRef = useRef(false);
  /**
   * Teacher rejoin without waiting on HTTP: the fresh token is fetched in the
   * background. An ended class or a stopped sign-in still ends this tab; a
   * good answer is kept for the next rejoin without remounting now.
   */
  const checkTeacherToken = useCallback(async () => {
    if (tokenCheckRef.current) return;
    tokenCheckRef.current = true;
    try {
      // rejoin=1: this tab may be republishing its share (lib/sharePark); keep the stage.
      const res = await roomFetch(code, '/token?rejoin=1');
      const outcome = rejoinOutcome(res.status);
      if (outcome === 'retry') return;
      const body = await res.json().catch(() => ({}));
      if (outcome === 'ended') {
        noteClassEnded(code);
        setClassEnded(true);
        setTokenData(null);
      } else if (outcome === 'stop') {
        setError(res.status === 401 ? 'Your sign-in on this device has ended. Sign in again to go back to the class.' : body.error || 'Could not rejoin the class');
        setTokenData(null);
      } else if (body?.token) {
        tokenRef.current = body as TokenPayload;
      }
    } catch {
      // Network still down: the next rejoin checks again.
    } finally {
      tokenCheckRef.current = false;
    }
  }, [code]);

  const rejoin = useCallback(async (opts?: { connectFailures?: number }) => {
    const r = rejoinRef.current;
    if (r.running) return;
    r.running = true;
    setRejoining(true);
    const failures = opts?.connectFailures ?? 0;
    try {
      for (let attempt = 0; !r.unmounted; attempt++) {
        // A failed connect backs off by how many connects failed in a row (the
        // SFU is likely overloaded); other rejoins use the normal schedule.
        // The teacher (one per class) always uses the short teacher schedule.
        const wait = isTeacher
          ? teacherRejoinDelayMs(attempt)
          : failures > 0
            ? connectRetryDelayMs(failures + attempt)
            : rejoinDelayMs(attempt);
        clog('retry', { attempt, failures, wait: Math.round(wait), online: navigator.onLine });
        await new Promise((res) => window.setTimeout(res, wait));
        if (r.unmounted) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          await new Promise<void>((res) => {
            const done = () => {
              window.removeEventListener('online', done);
              res();
            };
            window.addEventListener('online', done);
            window.setTimeout(done, 10_000);
          });
          continue;
        }
        const held = tokenRef.current;
        if (isTeacher && held && tokenReusableForRejoin(held.token, Date.now())) {
          // Start the new connection only once LiveKit answers; probe again
          // about every second until then (lib/rejoinPolicy livekitAnswers).
          if (!(await livekitAnswers(held.url))) {
            attempt = 0;
            continue;
          }
          if (r.unmounted) return;
          everConnectedRef.current = false;
          setTokenData(held);
          connectedAtRef.current = Date.now();
          setConnKey((k) => k + 1);
          void checkTeacherToken();
          return;
        }
        let res: Response | null = null;
        try {
          // A request sent while the network is cut must not hang on TCP retry
          // back-off after it returns: give up and try again (Part G2).
          // AbortController + timer, not AbortSignal.timeout: older iPads lack it.
          const ac = new AbortController();
          const timer = window.setTimeout(() => ac.abort(), REJOIN_TOKEN_TIMEOUT_MS);
          try {
            res = await roomFetch(code, '/token?rejoin=1', { signal: ac.signal });
          } finally {
            window.clearTimeout(timer);
          }
        } catch {
          res = null;
        }
        if (!res) continue;
        const outcome = rejoinOutcome(res.status);
        if (outcome === 'retry') continue;
        const body = await res.json().catch(() => ({}));
        if (outcome === 'ended') {
          noteClassEnded(code);
          setClassEnded(true);
          setTokenData(null);
          return;
        }
        if (outcome === 'stop') {
          setError(
            res.status === 401
              ? 'Your sign-in on this device has ended. Sign in again to go back to the class.'
              : body.error || 'Could not rejoin the class'
          );
          setTokenData(null);
          return;
        }
        await sleepConnectDelay(body);
        if (r.unmounted) return;
        everConnectedRef.current = false;
        setMediaProfile(parseMediaProfile(body.mediaProfile));
        setStaffMeetingQuality(body.staffMeeting === true);
        setTokenData(body);
        connectedAtRef.current = Date.now();
        setConnKey((k) => k + 1);
        return;
      }
    } finally {
      r.running = false;
      setRejoining(false);
    }
  }, [code, isTeacher, checkTeacherToken]);

  const onDisconnected = useCallback(
    (reason?: DisconnectReason) => {
      const leaving = rejoinRef.current.unmounted || leavingNow();
      if (shouldAutoRejoin(reason, { leaving })) {
        if (isTeacher) noteTeacherDrop(code, reason);
        void rejoin();
        return;
      }
      if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
        // Our own previous connection being evicted by this tab's rejoin: not another device.
        if (isOwnStaleDuplicate({ rejoining: rejoinRef.current.running, connectedAt: connectedAtRef.current, now: Date.now() })) return;
        if (!isTeacher) {
          setFinished((f) => f ?? 'replaced');
          setTokenData(null);
        } else {
          setHandoff((h) => h ?? 'device');
          setTokenData(null);
          window.dispatchEvent(new Event(SESSION_CHECK_EVENT));
        }
        return;
      }
      if (reason === DisconnectReason.PARTICIPANT_REMOVED && isTeacher) {
        // Only a newer sign-in removes the teacher from the SFU (sessionKick).
        setHandoff((h) => h ?? 'device');
        setTokenData(null);
        window.dispatchEvent(new Event(SESSION_CHECK_EVENT));
        return;
      }
      // Room deletion under load often arrives as PARTICIPANT_REMOVED. One
      // cached /state read decides ended vs removed. Never call it a kick
      // until that probe says the student was removed from a live class.
      if (!isTeacher && (reason === DisconnectReason.PARTICIPANT_REMOVED || reason === DisconnectReason.ROOM_DELETED)) {
        const roomDeleted = reason === DisconnectReason.ROOM_DELETED;
        const participantRemoved = reason === DisconnectReason.PARTICIPANT_REMOVED;
        void (async () => {
          try {
            if (classEndedNoted(code)) {
              noteClassEnded(code);
              setFinished((f) => preferFinish(f, 'ended'));
              setClassEnded(true);
              setTokenData(null);
              return;
            }
            const probed = await onceCached({
              key: `end:${code}`,
              now: Date.now(),
              ttlMs: 15_000,
              cache: endProbeCache,
              inflight: endProbeInflight,
              load: async () => {
                const res = await roomFetch(code, '/state');
                const body = (await res.json().catch(() => null)) as ProbeBody;
                return { httpStatus: res.status, body };
              },
            });
            const verdict = verdictFromProbe({
              httpStatus: probed.httpStatus,
              body: probed.body,
              roomDeleted,
              participantRemoved,
              sawClassEnded: classEndedNoted(code),
              leaving: leavingNow(),
            });
            if (verdict === 'ended') {
              noteClassEnded(code);
              setFinished((f) => preferFinish(f, 'ended'));
              setClassEnded(true);
              setTokenData(null);
            } else if (verdict === 'removed') {
              setFinished((f) => (f && f !== 'removed' ? f : 'removed'));
              setTokenData(null);
            } else if (verdict === 'replaced') {
              setFinished((f) => f ?? 'replaced');
              setTokenData(null);
            } else if (verdict === 'rejoin') {
              void rejoin();
            }
          } catch (e) {
            console.warn('disconnect settle', e);
            if (roomDeleted || classEndedNoted(code)) {
              noteClassEnded(code);
              setFinished((f) => preferFinish(f, 'ended'));
              setClassEnded(true);
              setTokenData(null);
            } else {
              void rejoin();
            }
          }
        })();
      }
    },
    [isTeacher, rejoin, code]
  );

  /**
   * Stable on purpose: LiveKitRoom lists onError among its connect effect's
   * dependencies, so a new function on each render called room.connect() again.
   * While the room was down that started a stray connect on the old Room after
   * every re-render (seen 13 ms after each disconnect in the Dec 9 cut tests).
   */
  const onRoomConnected = useCallback(() => {
    everConnectedRef.current = true;
    connectFailuresRef.current = 0;
  }, []);
  const onRoomError = useCallback(
    (e: Error) => {
      console.error('LiveKit', e);
      // Our own abort of a connect (a rejoin remounting) is not a failure.
      if (isCancelledConnect(e)) return;
      // Join wave: the first connect (or its negotiation) timed out. Retry
      // with a fresh token (and a fresh pacing slot) after a backoff that
      // grows with each consecutive failure, so an overloaded SFU is not hammered.
      if (!everConnectedRef.current && (isNegotiationError(e) || e?.name === 'ConnectionError')) {
        connectFailuresRef.current += 1;
        if (connectFailuresRef.current === 1) firstConnectFailAtRef.current = Date.now();
        const failingForMs = Date.now() - firstConnectFailAtRef.current;
        clog('connfail', { err: e?.name ?? 'Error', n: connectFailuresRef.current, neg: isNegotiationError(e) });
        if (stopRetrying(isTeacher, connectFailuresRef.current, failingForMs)) {
          // Part H: stop hitting the SFU; show what to try (cantConnect screen).
          console.warn('connect failed', connectFailuresRef.current, 'times in a row; stopped retrying');
          clog('cantconnect', { n: connectFailuresRef.current, ms: failingForMs });
          setCantConnect(true);
          setTokenData(null);
          return;
        }
        void rejoin({ connectFailures: connectFailuresRef.current });
      }
    },
    [rejoin, isTeacher]
  );

  /**
   * "Home" from the class-ended screen: teachers → dashboard, school-app
   * students → /student (their next class), guests → /. When the room had
   * already ended on load we never saw `me`, so ask whether a school-app
   * session exists.
   */
  const goHomeAfterEnd = useCallback(async () => {
    if (isTeacher) return router.push('/teacher/dashboard');
    let school = !!schoolStudent || isSchoolStudentTab();
    if (!school) {
      // Ended before we saw `me`, or an older tab: ask for a school session.
      try {
        school = (await fetch('/api/student/check', { cache: 'no-store' })).ok;
      } catch {
        school = false;
      }
    }
    router.push(studentHomePath(school));
  }, [isTeacher, schoolStudent, router]);

  const [endedSessionId, setEndedSessionId] = useState<string | null>(null);
  const markEnded = useCallback((classSessionId: string | null, endedBy?: 'teacher' | 'admin') => {
    forgetMediaChoice(code);
    setClassEnded(true);
    if (endedBy === 'admin') setEndedByAdmin(true);
    if (classSessionId) setEndedSessionId(classSessionId);
    setTokenData(null);
  }, [code]);
  const finish = useCallback((r: FinishReason) => {
    setFinished((f) => f ?? r);
    setTokenData(null);
  }, []);

  const load = useCallback(async () => {
    // If this tab is not explicitly a student tab, prefer the teacher session.
    // Stale sessionStorage 'student' from a prior join-as-student on the same
    // phone/browser was flipping teachers into the student UI after lobby enter.
    let tabRole = getClassroomRole(code);
    if (tabRole !== 'student') {
      try {
        const meRes = await fetch('/api/auth/me', { cache: 'no-store' });
        const me = await meRes.json();
        if (me.role === 'teacher') {
          await claimTeacherTab(code);
          tabRole = 'teacher';
        }
      } catch {
        /* ignore */
      }
    }

    // Students: fetch the media token in parallel with the first /state
    // (one round trip less on the join path; run-4 profiling). A waiting
    // student's token request just fails with 403 and is ignored.
    const tokEarly = tabRole === 'student' ? roomFetch(code, '/token').catch(() => null) : null;
    const stateRes = await roomFetch(code, '/state');
    const state = await stateRes.json();
    if (!stateRes.ok) {
      if (stateRes.status === 410 || state.ended) {
        noteClassEnded(code);
        setClassEnded(true);
        return;
      }
      setError(state.error || 'Room error');
      return;
    }
    if (state.status === 'ENDED' || state.ended) {
      noteClassEnded(code);
      setClassEnded(true);
      return;
    }
    if (state.public) {
      router.replace(`/join/${code}?as=student`);
      return;
    }
    if (state.me?.status === 'WAITING') {
      router.replace(`/join/${code}?waiting=1&as=student`);
      return;
    }

    // Prefer teacher whenever the server says so and this tab did not
    // explicitly choose join-as-student (sessionStorage or act-as cookie).
    const explicitStudent =
      getClassroomRole(code) === 'student' || !!state.actingAsStudent;
    if (state.isTeacher && !explicitStudent) {
      rememberClassroomRole(code, 'teacher');
      setIsTeacher(true);
    } else {
      rememberClassroomRole(code, 'student');
      setIsTeacher(false);
    }

    if (typeof state.staffMeeting === 'boolean') setMeetingMode(state.staffMeeting);
    if (state.me?.viaSchoolApp) markSchoolStudentTab();
    setSchoolStudent(!!state.me?.viaSchoolApp || isSchoolStudentTab());
    setDisplayName(state.me?.displayName || 'You');
    setCanPublishVideo(!!state.me?.canPublishVideo);

    const early = tokEarly ? await tokEarly : null;
    const tokRes = early && early.ok ? early : await roomFetch(code, '/token');
    const tok = await tokRes.json();
    if (!tokRes.ok) {
      if (tokRes.status === 410 || tok.ended) {
        noteClassEnded(code);
        setClassEnded(true);
        return;
      }
      setError(tok.error || 'Could not get media token');
      return;
    }
    // Join-wave pacing slot from the server (students only; 0 when quiet).
    await sleepConnectDelay(tok);
    setMediaProfile(parseMediaProfile(tok.mediaProfile));
    setStaffMeetingQuality(tok.staffMeeting === true);
    setTokenData(tok);
  }, [code, router]);

  /** Part D: a network failure while loading shows the error screen (with Try again), never an endless spinner. */
  const safeLoad = useCallback(async () => {
    try {
      await load();
    } catch {
      setError(LOAD_NETWORK_ERROR);
    }
  }, [load]);

  useEffect(() => {
    void safeLoad();
  }, [safeLoad]);

  const [retrying, setRetrying] = useState(false);
  /** Part D: "Try again" on the error screen: load the class afresh (new token, new connection). */
  const retryJoin = useCallback(async () => {
    setRetrying(true);
    setError('');
    setTokenData(null);
    everConnectedRef.current = false;
    setConnKey((k) => k + 1);
    try {
      await safeLoad();
    } finally {
      setRetrying(false);
    }
  }, [safeLoad]);

  useEffect(() => {
    if (classEnded || finished) void exitFullscreenIfActive();
  }, [classEnded, finished]);

  /** "Use this device instead": deliberately take the class back (kicks the other connection). */
  const takeBack = useCallback(async () => {
    setTakingBack(true);
    const back = `/classroom/${code}`;
    if (handoff === 'session') {
      window.location.href = loginHref('signed_in_elsewhere', back);
      return;
    }
    try {
      const res = await fetch('/api/auth/status', { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as { role?: string | null; reason?: unknown };
      if (isEndedReason(data.reason) || (isTeacher && !data.role)) {
        // Replaced session: a fresh sign-in is needed, then straight back here.
        window.location.href = loginHref(isEndedReason(data.reason) ? data.reason : 'signed_in_elsewhere', back);
        return;
      }
    } catch {
      /* offline: the token request below reports it */
    }
    setHandoff(null);
    setTakingBack(false);
    void load();
  }, [code, load, handoff, isTeacher]);

  // NOTE: room state is polled by useRoomState() inside RoomInner (2s, slower once server pushes are live), which
  // also surfaces the ENDED transition via onClassEnded(). A second /state
  // poller used to live here and doubled the load on the hottest endpoint in the
  // app for no behavioural gain — the props below are initial values that
  // effectiveCanPublish / effectiveMuted immediately override from `state`.

  const endedAnyway = classEnded || classEndedNoted(code);
  const shownFinish: FinishReason | null = finished === 'removed' && endedAnyway ? 'ended' : finished;
  if (shownFinish || (endedAnyway && !isTeacher && getClassroomRole(code) === 'student')) {
    return (
      <StudentFinished
        reason={shownFinish ?? 'ended'}
        code={code}
        offerFeedback={Boolean(schoolStudent && (shownFinish === 'ended' || (endedAnyway && !shownFinish)))}
        schoolStudent={!!schoolStudent}
      />
    );
  }

  if (handoff) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6">
        <div className="max-w-md rounded-2xl border border-white/10 bg-surface-1 p-8 text-center shadow-lift">
          <p className="font-display text-2xl font-semibold tracking-tight">
            {w(handoff === 'session' ? 'You were signed in on another device' : 'Class continued on another device')}
          </p>
          <p className="mt-2 text-sm text-slate-400">
            {w(
              handoff === 'session'
                ? 'This device was disconnected from the class because your account signed in somewhere else.'
                : 'This class was opened with your account on another device or tab, so this one was disconnected. The class itself carries on there.'
            )}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button onClick={() => void takeBack()} disabled={takingBack}>
              {takingBack ? 'Checking…' : 'Use this device instead'}
            </Button>
            <Button variant="secondary" onClick={() => router.push(isTeacher ? '/teacher/dashboard' : '/')}>
              {isTeacher ? 'Dashboard' : 'Home'}
            </Button>
          </div>
        </div>
      </main>
    );
  }

  if (classEnded) {
    const endCopy = classEndedCopy(isTeacher, endedByAdmin ? 'admin' : undefined);
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6" data-finished="ended">
        <div className="max-w-md rounded-2xl border border-white/10 bg-surface-1 p-8 text-center shadow-lift">
          <p className="font-display text-2xl font-semibold tracking-tight">{w(endCopy.title)}</p>
          <p className="mt-2 text-sm text-slate-400">{w(endCopy.body)}</p>
          {isTeacher && endedSessionId && <TeacherClassSummary classSessionId={endedSessionId} />}
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button variant={isTeacher ? 'primary' : 'secondary'} onClick={() => void goHomeAfterEnd()}>
              {isTeacher ? 'Dashboard' : 'Home'}
            </Button>
            {isTeacher && w('class') === 'class' && (
              <Button variant="secondary" onClick={() => router.push('/teacher/attendance')}>
                Attendance
              </Button>
            )}
          </div>
        </div>
      </main>
    );
  }

  if (cantConnect) {
    return (
      <main data-testid="cant-connect" className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="text-lg font-semibold text-slate-100">{w("We can't connect you to the class")}</h1>
        <ul className="max-w-md list-disc space-y-1 pl-5 text-left text-sm text-slate-300">
          <li>Switch to another network: mobile data instead of Wi-Fi, or the other way round.</li>
          <li>Some school or office Wi-Fi blocks video classes. Try another network if you can.</li>
          <li>{w('Open the class in Chrome, or update this browser.')}</li>
          <li>{w('The class may be very busy right now. Wait a minute, then try again.')}</li>
        </ul>
        <div className="flex flex-wrap justify-center gap-2">
          <Button
            data-testid="cant-connect-retry"
            disabled={retrying}
            onClick={() => {
              connectFailuresRef.current = 0;
              setCantConnect(false);
              void retryJoin();
            }}
          >
            {retrying ? 'Trying…' : 'Try again'}
          </Button>
          <Button variant="secondary" onClick={() => void goHomeAfterEnd()}>
            Home
          </Button>
        </div>
      </main>
    );
  }

  if (error) {
    const signIn = isTeacher && /sign in again|unauthori[sz]ed/i.test(error);
    return (
      <main data-testid="class-error" className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-danger-fg">{error}</p>
        <p className="max-w-md text-sm text-slate-400">
          {signIn
            ? 'You may have signed in on another device.'
            : w('Check the internet connection on this device, then press Try again. The class keeps going while you reconnect.')}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {signIn ? (
            <Button data-testid="class-error-signin" onClick={() => (window.location.href = loginHref('signed_in_elsewhere', `/classroom/${code}`))}>
              Sign in again
            </Button>
          ) : (
            <Button data-testid="class-error-retry" disabled={retrying} onClick={() => void retryJoin()}>
              {retrying ? 'Trying…' : 'Try again'}
            </Button>
          )}
          <Button variant="secondary" onClick={() => void goHomeAfterEnd()}>
            Home
          </Button>
        </div>
      </main>
    );
  }

  if (!tokenData) {
    return <PageLoading label="Connecting to classroom…" />;
  }

  return (
    <LiveKitRoom
      key={connKey}
      token={tokenData.token}
      serverUrl={tokenData.url}
      connect
      video={false}
      audio={false}
      options={{
        // Minimizing the window must not drop the room. pagehide is how some
        // browsers report that; the socket still closes if the tab is destroyed.
        // Teachers: minimizing must not drop the room (pagehide on some browsers).
        // Students: tab close must send leave so the roster drops in ~5s, not ~23s.
        disconnectOnPageLeave: !isTeacher,
        // Subscribers ask the SFU for the video layer that fits the element
        // showing it (teacher camera: 180p/360p/720p simulcast). Kept playing in
        // background tabs so a student alt-tabbing back never sees a frozen
        // share while the stream resumes.
        // Phones (touch + small screen) count CSS pixels 1:1, so a phone
        // receives the 720p share layer (≈1 Mbps in video mode) instead of
        // the top layer its device-pixel ratio would ask for; laptops and
        // tablets showing the share large get the top layer.
        adaptiveStream: { pauseVideoInBackground: false, pixelDensity: subscriberPixelDensity() },
        // Publishers stop encoding simulcast layers nobody is receiving.
        dynacast: true,
        // Jittered exponential backoff: a mass drop must not retry in lockstep.
        reconnectPolicy: classroomReconnectPolicy(),
        // Per-track options in SelectivePublisher / screen share override these.
        publishDefaults: {
          simulcast: false,
          backupCodec: false,
          dtx: true,
          red: true,
          audioPreset: AudioPresets.speech,
          videoEncoding: studentCamera().encoding,
          screenShareEncoding: screenShare().encoding,
        },
      }}
      // Students never auto-subscribe: StudentMediaPrivacy subscribes them to
      // the teacher's tracks and classmates' microphones only, never to other
      // students' cameras. The teacher keeps auto-subscribe (sampled cameras).
      connectOptions={{ peerConnectionTimeout: 20_000, autoSubscribe: isTeacher }}
      className="h-dvh-safe overflow-hidden"
      onConnected={onRoomConnected}
      onError={onRoomError}
      onDisconnected={onDisconnected}
    >
      {!isTeacher && <StudentLeaveOnPageHide />}
      <ReconnectWatchdog stuckMs={stuckReconnectMs(isTeacher)} onStuck={() => void rejoin()} />
      <ResumeGuard onBigDrop={() => void rejoin()} />
      <ClientTelemetry />
      {isTeacher && <TeacherPulse />}
      {isTeacher && <TeacherNetGuard />}
      {rejoining && (
        <div className="pointer-events-none fixed left-1/2 top-2 z-[80] -translate-x-1/2 rounded-full bg-amber-500/90 px-3 py-1 text-xs font-semibold text-black" data-testid="rejoining">
          Reconnecting to class…
        </div>
      )}
      <RoomInner
        code={code}
        isTeacher={isTeacher}
        canPublishVideo={canPublishVideo}
        mutedByTeacher={tokenData.mutedByTeacher}
        visibleIdentities={tokenData.visibleIdentities}
        displayName={displayName}
        onVisibilityChange={setCanPublishVideo}
        onClassEnded={markEnded}
        onFinished={finish}
      />
    </LiveKitRoom>
  );
}

const LOAD_NETWORK_ERROR = 'Could not reach the class server.';

/** Leave / End pressed: this tab's disconnect is not a drop. */
function markLeaving(code: string) {
  try {
    (window as Window & { __classroomLeaving?: boolean }).__classroomLeaving = true;
    sessionStorage.removeItem(`egk-tab-closed:${code}`);
  } catch {
    /* ignore */
  }
}

/* ---- Part D (Dec 8): the teacher's drops, reported to the admin once the class is back ---- */
type DropNote = { kind: 'rejoin' | 'reload'; at: number; reason?: string; hidden: boolean; offline: boolean };
const teacherDropNotes = new Map<string, DropNote>();
const sentDropKeys = new Set<string>();

function netType(): string | undefined {
  try {
    const c = (navigator as Navigator & { connection?: { effectiveType?: string; type?: string } }).connection;
    const t = c?.type && c.type !== 'unknown' ? c.type : c?.effectiveType;
    return t && /^[a-z0-9-]{1,16}$/.test(t) ? t : undefined;
  } catch {
    return undefined;
  }
}

function noteTeacherDrop(code: string, reason?: DisconnectReason) {
  if (teacherDropNotes.has(code)) return; // first drop of a streak keeps its start time
  const name = reason == null ? undefined : (DisconnectReason as unknown as Record<number, string>)[reason];
  teacherDropNotes.set(code, {
    kind: 'rejoin',
    at: Date.now(),
    reason: name && /^[A-Z_]{1,40}$/.test(name) ? name : undefined,
    hidden: document.visibilityState === 'hidden',
    offline: navigator.onLine === false,
  });
}

/** Tab closed or reloaded mid-class (not Leave/End): reported if the class is opened again soon. */
function noteTeacherTabClosed(code: string) {
  try {
    sessionStorage.setItem(`egk-tab-closed:${code}`, JSON.stringify({ at: Date.now(), hidden: document.visibilityState === 'hidden' }));
  } catch {
    /* private mode: not reported */
  }
}

function clearTeacherDropNote(code: string) {
  teacherDropNotes.delete(code);
  try {
    sessionStorage.removeItem(`egk-tab-closed:${code}`);
  } catch {
    /* ignore */
  }
}

/** The drop to report for this (re)connected room, if any (cleared once the server has it). */
function peekTeacherDropNote(code: string, mobile: boolean): Record<string, unknown> | null {
  const now = Date.now();
  const n = teacherDropNotes.get(code);
  if (n) {
    return { key: `${code}:${n.kind}:${n.at}`, kind: n.kind, downMs: now - n.at, ...(n.reason ? { reason: n.reason } : {}), hidden: n.hidden, offline: n.offline, net: netType(), mobile };
  }
  try {
    const raw = sessionStorage.getItem(`egk-tab-closed:${code}`);
    const c = raw ? (JSON.parse(raw) as { at?: number; hidden?: boolean }) : null;
    // Opened again within 30 minutes: the teacher meant to stay in class.
    if (c?.at && now - c.at < 30 * 60_000 && now >= c.at) {
      return { key: `${code}:reload:${c.at}`, kind: 'reload', downMs: now - c.at, hidden: !!c.hidden, offline: false, net: netType(), mobile };
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** Pages that are navigating away (Leave / End) mark this so the disconnect is not treated as a drop. */
function leavingNow(): boolean {
  try {
    return (window as Window & { __classroomLeaving?: boolean }).__classroomLeaving === true;
  } catch {
    return false;
  }
}

/**
 * Tears the room down when LiveKit is stuck reconnecting (peer connections
 * left in "new" after a long drop) so the outer component rejoins with a new
 * Room. Also rejoins when the browser comes back online while disconnected.
 */
/**
 * Tab close / navigation: send LiveKit leave immediately. Minimizing uses
 * visibilitychange (not pagehide with persisted=false) on desktop; a brief
 * reconnect after a refresh is absorbed by STUDENT_GONE_GRACE_MS.
 */
function StudentLeaveOnPageHide() {
  const room = useRoomContext();
  useEffect(() => {
    if (!room) return;
    const onHide = (e: PageTransitionEvent) => {
      if (e.persisted) return;
      void room.disconnect(true).catch(() => undefined);
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [room]);
  return null;
}

/**
 * Big sessions rejoin instead of resuming (lib/resumeGuard). The size is
 * measured while connected; when a drop starts on a session too big to
 * resume, the app's own rejoin (new token, fresh connection, our publisher
 * sets the mic and camera up again) starts at once, instead of a resume that
 * LiveKit would refuse. LiveKit's built-in full reconnect is not used: in
 * local tests it lost the teacher mic or the teacher (Dec 9).
 */
function ResumeGuard({ onBigDrop }: { onBigDrop: () => void }) {
  const room = useRoomContext();
  const cb = useRef(onBigDrop);
  cb.current = onBigDrop;
  useEffect(() => {
    if (!room) return;
    let big = false;
    let last = { mlines: 0, kb: 0 };
    const measure = () => {
      if (room.state !== ConnectionState.Connected) return;
      const m = measureSession((room as unknown as { engine?: Parameters<typeof measureSession>[0] }).engine);
      if (m.big && !big) {
        console.info('resume guard: session too big to resume; a drop will rejoin', m.mlines, m.kb);
        clog('resume', { phase: 'big', mlines: m.mlines, kb: m.kb });
      }
      last = { mlines: m.mlines, kb: m.kb };
      big = m.big;
    };
    const onDrop = () => {
      if (!big) return;
      big = false;
      clog('resume', { phase: 'rejoin', mlines: last.mlines, kb: last.kb });
      void room.disconnect(false).catch(() => undefined);
      cb.current();
    };
    const iv = window.setInterval(measure, 5000);
    room.on(RoomEvent.TrackSubscribed, measure);
    room.on(RoomEvent.LocalTrackPublished, measure);
    room.on(RoomEvent.Reconnecting, onDrop);
    room.on(RoomEvent.SignalReconnecting, onDrop);
    return () => {
      window.clearInterval(iv);
      room.off(RoomEvent.TrackSubscribed, measure);
      room.off(RoomEvent.LocalTrackPublished, measure);
      room.off(RoomEvent.Reconnecting, onDrop);
      room.off(RoomEvent.SignalReconnecting, onDrop);
    };
  }, [room]);
  return null;
}

function ReconnectWatchdog({ onStuck, stuckMs }: { onStuck: () => void; stuckMs: number }) {
  const room = useRoomContext();
  const cb = useRef(onStuck);
  cb.current = onStuck;
  useEffect(() => {
    if (!room) return;
    let since: number | null = null;
    const iv = window.setInterval(() => {
      const st = room.state;
      const busy = st === ConnectionState.Reconnecting || st === ConnectionState.SignalReconnecting;
      if (!busy) {
        since = null;
        return;
      }
      since ??= Date.now();
      if (Date.now() - since > stuckMs) {
        since = null;
        void room.disconnect(false).catch(() => undefined);
        cb.current();
      }
    }, 2000);
    const onOnline = () => {
      if (room.state === ConnectionState.Disconnected) cb.current();
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(iv);
      window.removeEventListener('online', onOnline);
    };
  }, [room, stuckMs]);
  return null;
}

/**
 * Teacher's finished screen: when the class ran, and who came, from the same
 * report the attendance page uses. One request; nothing shows if it fails.
 */
function TeacherClassSummary({ classSessionId }: { classSessionId: string }) {
  const [facts, setFacts] = useState<string[] | null>(null);
  useEffect(() => {
    let alive = true;
    void fetch(`/api/teacher/attendance/sessions?sessionId=${encodeURIComponent(classSessionId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { rows?: ClassSummaryRow[] } | null) => {
        const row = d?.rows?.[0];
        if (alive && row) setFacts(classSummaryFacts(row));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [classSessionId]);
  if (!facts) return null;
  return (
    <ul className="mt-4 space-y-1 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-left text-sm text-slate-200" data-testid="class-summary">
      {facts.map((f) => (
        <li key={f}>{f}</li>
      ))}
    </ul>
  );
}

/**
 * Static end screen for students. Rendering it unmounted LiveKitRoom and
 * RoomInner (LiveKit disconnected, tracks stopped, polls and listeners gone);
 * it makes no requests itself. window.close() works when the tab was opened
 * by the school app; otherwise the student closes it.
 */
function StudentFinished({
  reason,
  code,
  offerFeedback,
  schoolStudent,
}: {
  reason: FinishReason;
  code: string;
  offerFeedback?: boolean;
  schoolStudent?: boolean;
}) {
  // Item 7: only students still in class when it ended get the form; the
  // server decides (a student who left mid-class gets the plain screen).
  const [eligible, setEligible] = useState<boolean | null>(offerFeedback && reason === 'ended' ? null : false);
  useEffect(() => {
    if (eligible !== null) return;
    let alive = true;
    void roomFetch(code, '/feedback')
      .then((r) => r.json())
      .then((d: { eligible?: boolean }) => alive && setEligible(!!d.eligible))
      .catch(() => alive && setEligible(false));
    return () => {
      alive = false;
    };
  }, [code, eligible]);
  const showForm = eligible === true;
  const [formDone, setFormDone] = useState(false);
  useEffect(() => {
    window.dispatchEvent(new Event(CLASS_FINISHED_EVENT));
  }, []);
  useEffect(() => {
    // A student who left or was removed can rejoin, so that screen stays open.
    if ((showForm && !formDone) || eligible === null || reason === 'left' || reason === 'removed') return;
    try {
      window.close();
    } catch {
      /* blocked: the screen stays */
    }
  }, [showForm, formDone, eligible, reason]);
  const copy = finishCopy(reason);
  const w = useWords();
  const staff = w('class') !== 'class';
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6" data-finished={reason}>
      <div className="max-w-md rounded-2xl border border-white/10 bg-surface-1 p-8 text-center shadow-lift">
        <p className="font-display text-2xl font-semibold tracking-tight">{w(copy.title)}</p>
        <p className="mt-2 text-sm text-slate-400">{w(copy.body)}</p>
        {showForm && !formDone && <FeedbackForm code={code} onDone={() => setFormDone(true)} />}
        {(reason === 'left' || reason === 'removed') && (
          <a
            href={staff ? staffJoinPath(code) : schoolStudent ? '/student' : `/join/${code}`}
            className="btn-primary mt-5 inline-flex px-4 py-2 text-sm"
            data-testid="rejoin-class"
          >
            {reason === 'removed' ? 'Join again' : w('Rejoin class')}
          </a>
        )}
      </div>
    </main>
  );
}

