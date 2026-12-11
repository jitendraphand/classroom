'use client';

import { IconButton } from '@/components/ui/IconButton';
import { Button } from '@/components/ui/Button';
import {
  IconMic,
  IconMicOff,
  IconCam,
  IconCamOff,
  IconScreen,
  IconLeave,
  IconChat,
  IconHand,
  IconUsers,
  IconBoard,
  IconVideo,
  IconFilm,
} from '@/components/ui/Icons';
import { cn } from '@/lib/cn';
import { LeaveEndMenu } from './LeaveEndMenu';
import { MicOptions } from './MicOptions';
import { useSyncExternalStore } from 'react';
import { micHealth, onMicHealth } from '@/lib/audio/micHealth';
import type { ReactNode } from 'react';
import { useWords } from './meetingMode';

/** A toolbar button with a short visible caption under it (dock and phone bar; not the narrow rail). */
function Tool({ caption, show, wide, children }: { caption: string; show: boolean; wide?: boolean; children: ReactNode }) {
  if (!show) return <>{children}</>;
  return (
    <div className={cn('flex flex-col items-center gap-1', wide ? 'min-w-[3.5rem]' : 'w-12')}>
      {children}
      <span className="max-w-full truncate text-[10px] font-medium leading-none text-slate-300" aria-hidden>
        {caption}
      </span>
    </div>
  );
}

/** Small amber "!" on a mic or camera button the browser blocked (Dec 7). */
export function BlockedBadge() {
  return (
    <span
      className="pointer-events-none absolute -right-1 -top-1 z-[2] grid h-[18px] w-[18px] place-items-center rounded-full bg-amber-400 text-[11px] font-bold leading-none text-slate-900 ring-2 ring-slate-900"
      aria-hidden
      data-testid="media-blocked-badge"
    >
      !
    </span>
  );
}

type Props = {
  micOn: boolean;
  camOn: boolean;
  /** Dec 7: wanted on, but the browser or device blocked it (the button shows off with a "!"; a tap retries). */
  micBlocked?: boolean;
  camBlocked?: boolean;
  screenOn: boolean;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onToggleScreen: () => void;
  /** Teacher: open/close the whiteboard (shared with students over data channels). */
  onToggleWhiteboard?: () => void;
  /** Teacher (Dec 6): show a YouTube video to the class, or stop it. */
  onYoutube?: () => void;
  youtubeOn?: boolean;
  whiteboardOn?: boolean;
  /** A paused board this class can reopen as it was (Dec 3). */
  whiteboardPaused?: boolean;
  onLeave: () => void;
  isTeacher?: boolean;
  onEnd?: () => void;
  /** Teacher: mute every student (no "allow all to unmute": unmute is per student, Nov 25). */
  onMuteAll?: () => void;
  canPublishVideo: boolean;
  mutedByTeacher?: boolean;
  /**
   * Student mic locked for a reason other than a teacher mute (e.g. the
   * teacher is not connected). Disables unmute and shows this short reason.
   */
  micLockReason?: string | null;
  /** Student: why the mic is locked, instead of "Muted by teacher" (e.g. the camera rule, Dec 1). */
  mutedNote?: string | null;
  /** When false, hide the screen-share button (students). Default true. */
  showScreenShare?: boolean;
  /** Dock sits in the bottom bar; float is a denser floating panel. */
  variant?: 'dock' | 'float';
  /**
   * Float only. 'rail': phone landscape, a slim vertical column of small
   * buttons (status text moves to a small pill at the top). 'phone': portrait
   * phone, tighter padding.
   */
  layout?: 'rail' | 'phone';
  /** Toggle chat floating panel (open ↔ close) */
  onToggleChat?: () => void;
  chatOpen?: boolean;
  chatUnread?: number;
  /** Teacher: toggle roster floating panel (open ↔ close) */
  onToggleRoster?: () => void;
  /** Staff meeting co-presenter (Dec 11 Part 5): the Roster button without the teacher's other controls. */
  showRoster?: boolean;
  rosterOpen?: boolean;
  /** Teacher: raised hands, badged on the roster button while it is closed. */
  handsCount?: number;
  /** Students in the spotlight: amber ★n on the Roster button (Dec 3). */
  spotlightCount?: number;
  /** Student raise-hand */
  handRaised?: boolean;
  onToggleHand?: () => void;
  /**
   * Fired on pointer-down / Enter / Space before the share click, so Firefox
   * and Safari can open the controls popup without consuming the gesture that
   * getDisplayMedia needs.
   */
  onPrepareScreenShare?: () => void;
  /** Student data saver (cycles off → Low quality → Audio + share only). */
  /** Student: cycles teacher+self / teacher / minimized. Shown only when set. */
  videoPanelLabel?: string;
  /** Rail: short word (Both / Teacher / Hidden). Full sentence stays in title. */
  videoPanelShortLabel?: string;
  onCycleVideoPanel?: () => void;
  /** Shown near the buttons while this student is in the speaking queue. */
  micWaitNote?: string | null;
};

export function Controls({
  micOn,
  camOn,
  micBlocked = false,
  camBlocked = false,
  screenOn,
  onToggleMic,
  onToggleCam,
  onToggleScreen,
  onToggleWhiteboard,
  onYoutube,
  youtubeOn = false,
  whiteboardOn,
  whiteboardPaused = false,
  onLeave,
  isTeacher,
  onEnd,
  onMuteAll,
  canPublishVideo: _canPublishVideo,
  mutedByTeacher,
  micLockReason,
  mutedNote,
  showScreenShare = true,
  variant = 'dock',
  layout,
  onToggleChat,
  chatOpen = false,
  chatUnread = 0,
  onToggleRoster,
  showRoster,
  rosterOpen = false,
  handsCount = 0,
  spotlightCount = 0,
  handRaised,
  onToggleHand,
  onPrepareScreenShare,
  videoPanelLabel,
  videoPanelShortLabel,
  onCycleVideoPanel,
  micWaitNote,
}: Props) {
  const w = useWords();
  void _canPublishVideo;
  const teacherMuted = !!mutedByTeacher && !isTeacher;
  const lockReason = !isTeacher && micLockReason ? micLockReason : null;
  const micLocked = teacherMuted || !!lockReason;
  const isFloat = variant === 'float';
  const rail = isFloat && layout === 'rail';
  const btn = rail ? ('sm' as const) : undefined;
  // Visible words under the icons wherever there is room (not the landscape rail).
  const captions = !rail;
  const micSend = useSyncExternalStore(onMicHealth, () => micHealth().state, () => 'off' as const);
  const micConnecting = micOn && !micLocked && micSend === 'connecting';
  const wide = !isFloat;

  return (
    <>
    <div
      className={cn(
        rail
          ? 'control-rail'
          : isFloat
            ? cn('control-float mx-auto w-auto max-w-[95vw]', layout === 'phone' && 'control-float-phone')
            : 'control-dock mx-auto w-full max-w-5xl'
      )}
    >
      <div
        className={cn(
          'flex items-center justify-center',
          rail ? 'flex-col gap-1' : 'flex-wrap',
          !rail && (isFloat ? 'gap-1' : 'gap-2')
        )}
      >
        <Tool caption={micLocked ? 'Muted' : micBlocked ? 'Blocked' : micConnecting ? 'Connecting' : 'Mic'} show={captions} wide={wide || !micLocked}>
        <span className="relative inline-flex items-center gap-1" data-mic-send={micOn && !micLocked ? micSend : 'off'}>
        {micConnecting && !micBlocked && (
          // #109: the mic is on but no audio has left yet: wait for the ring to stop.
          <span className="pointer-events-none absolute left-0 top-0 z-[1] h-full aspect-square animate-ping rounded-full border-2 border-amber-300/80" aria-hidden />
        )}
        <span className="relative inline-flex">
        {micBlocked && !micLocked && <BlockedBadge />}
        <IconButton
          size={btn}
          data-no-auto-fullscreen
          label={
            teacherMuted
              ? mutedNote || w('Muted by teacher')
              : lockReason
                ? lockReason
              : micBlocked
                ? 'Microphone blocked: tap to fix'
              : micOn
                ? 'Mute microphone'
                : 'Unmute microphone'
          }
          active={micOn && !micLocked && !micBlocked}
          danger={!micOn || micLocked || micBlocked}
          disabled={micLocked}
          onClick={() => {
            if (micLocked) return;
            onToggleMic();
          }}
        >
          {micOn && !micLocked && !micBlocked ? <IconMic /> : <IconMicOff />}
        </IconButton>
        </span>
        {!micLocked && <MicOptions isTeacher={!!isTeacher} small={rail} />}
        </span>
        </Tool>

        <Tool caption={camBlocked ? 'Blocked' : 'Camera'} show={captions} wide={wide}>
        <span className="relative inline-flex">
        {camBlocked && <BlockedBadge />}
        <IconButton
          size={btn}
          data-no-auto-fullscreen
          label={camBlocked ? 'Camera blocked: tap to fix' : camOn ? 'Turn camera off' : 'Turn camera on'}
          active={camOn && !camBlocked}
          danger={!camOn || camBlocked}
          onClick={onToggleCam}
        >
          {camOn && !camBlocked ? <IconCam /> : <IconCamOff />}
        </IconButton>
        </span>
        </Tool>

        {onCycleVideoPanel && (
          <Tool caption="Videos" show={captions} wide={wide}>
          <button
            type="button"
            data-testid="video-panel"
            aria-label="Video panel"
            // The full sentence is the title, which assistive tech also reads
            // as the description (aria-description is not valid on a button).
            title={videoPanelLabel || 'Video panel'}
            onClick={onCycleVideoPanel}
            className={cn(
              'inline-flex items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-center font-semibold leading-tight text-slate-100 hover:bg-white/[0.12]',
              rail
                ? 'h-auto min-h-[var(--rail-btn,36px)] w-[var(--rail-btn,36px)] flex-col gap-0.5 px-0.5 py-1 text-[8px]'
                : 'h-11 w-11'
            )}
          >
            <IconVideo size={rail ? 14 : 18} />
            {/* The rail has no captions: a one-word state (All / Teacher / Hidden) under the icon. */}
            {rail && <span className="max-w-full truncate">{videoPanelShortLabel || 'Videos'}</span>}
            <span className="sr-only">{videoPanelLabel || 'Video panel'}</span>
          </button>
          </Tool>
        )}

        {showScreenShare && (
          <Tool caption={screenOn ? 'Stop share' : 'Share'} show={captions} wide={wide}>
          <IconButton
            data-no-auto-fullscreen
            label={screenOn ? 'Stop sharing screen' : 'Share screen'}
            active={screenOn}
            onPointerDown={() => {
              if (!screenOn) onPrepareScreenShare?.();
            }}
            onKeyDown={(e) => {
              if (screenOn) return;
              if (e.key === 'Enter' || e.key === ' ') onPrepareScreenShare?.();
            }}
            onClick={onToggleScreen}
          >
            <IconScreen />
          </IconButton>
          </Tool>
        )}

        {onToggleWhiteboard && (
          <Tool caption={whiteboardPaused ? 'Resume board' : 'Whiteboard'} show={captions} wide={wide}>
          <IconButton
            label={
              whiteboardOn
                ? 'Stop whiteboard sharing'
                : whiteboardPaused
                  ? 'Resume the paused whiteboard (same board)'
                  : w('Share a whiteboard (students see it live)')
            }
            active={!!whiteboardOn}
            onClick={onToggleWhiteboard}
          >
            <span className="relative inline-flex">
              <IconBoard />
              {whiteboardPaused && !whiteboardOn && (
                <span
                  className="absolute -right-2 -top-1.5 flex h-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[8px] font-bold text-ink-950"
                  data-testid="wb-paused-badge"
                  aria-hidden
                >
                  ❚❚
                </span>
              )}
            </span>
          </IconButton>
          </Tool>
        )}

        {onYoutube && (
          <Tool caption="YouTube" show={captions} wide={wide}>
            <IconButton
              label={youtubeOn ? 'Stop the YouTube video' : w('Show a YouTube video (students watch in step with you)')}
              active={youtubeOn}
              onClick={onYoutube}
              data-testid="yt-button"
            >
              <IconFilm />
            </IconButton>
          </Tool>
        )}

        {!isTeacher && onToggleHand && (
          <Tool caption={handRaised ? 'Lower' : 'Hand'} show={captions} wide={wide}>
          <IconButton
            size={btn}
            data-no-auto-fullscreen
            label={handRaised ? 'Lower hand' : 'Raise hand'}
            active={!!handRaised}
            onClick={onToggleHand}
          >
            <IconHand />
          </IconButton>
          </Tool>
        )}

        {onToggleChat && (
          <Tool caption="Chat" show={captions} wide={wide}>
          <IconButton
            size={btn}
            label={chatOpen ? 'Close chat' : 'Open chat'}
            active={chatOpen}
            onClick={onToggleChat}
          >
            <span className="relative inline-flex">
              <IconChat />
              {!chatOpen && chatUnread > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-500 px-0.5 text-[9px] font-bold text-white">
                  {chatUnread > 9 ? '9+' : chatUnread}
                </span>
              )}
            </span>
          </IconButton>
          </Tool>
        )}

        {(isTeacher || showRoster) && onToggleRoster && (
          <Tool caption="Roster" show={captions} wide={wide}>
          <IconButton
            label={
              rosterOpen
                ? 'Close roster'
                : handsCount > 0
                  ? `Open roster (${handsCount} raised ${handsCount === 1 ? 'hand' : 'hands'})`
                  : 'Open roster'
            }
            active={rosterOpen}
            onClick={onToggleRoster}
          >
            <span className="relative inline-flex">
              <IconUsers />
              {!rosterOpen && handsCount > 0 && (
                <span
                  className="absolute -bottom-1.5 -left-2 flex h-4 min-w-4 items-center justify-center gap-px rounded-full bg-amber-400 px-0.5 text-[9px] font-bold text-ink-950"
                  aria-hidden
                >
                  <IconHand size={9} />
                  {handsCount > 9 ? '9+' : handsCount}
                </span>
              )}
              {spotlightCount > 0 && (
                <span
                  className="absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center gap-px rounded-full bg-amber-500 px-0.5 text-[9px] font-bold text-ink-950"
                  data-testid="dock-spot-count"
                  title={`${spotlightCount} in the spotlight`}
                >
                  ★{spotlightCount}
                </span>
              )}
            </span>
          </IconButton>
          </Tool>
        )}

        {!isFloat && (
          <div className="mx-1 hidden h-8 w-px bg-white/10 sm:block" aria-hidden />
        )}

        {isTeacher && onMuteAll && !isFloat && (
          <Button variant="warning" size="sm" onClick={onMuteAll}>
            Mute all
          </Button>
        )}

        {/* Teacher: one button, both choices (Leave: just me; End class: everyone).
            Students only have Leave. */}
        <Tool caption="Leave" show={captions} wide={wide}>
          {isTeacher && onEnd ? (
            <LeaveEndMenu
              onLeave={onLeave}
              onEnd={onEnd}
              triggerClassName="inline-flex h-11 w-11 items-center justify-center rounded-full border border-red-400/40 bg-red-500/80 text-white hover:bg-red-500"
            >
              <IconLeave />
            </LeaveEndMenu>
          ) : (
            <IconButton size={btn} data-no-auto-fullscreen label={w('Leave class')} danger onClick={onLeave}>
              <IconLeave />
            </IconButton>
          )}
        </Tool>
      </div>

      {micLocked && !rail && (
        <p
          className={cn('w-full text-center text-2xs text-amber-200/90', layout === 'phone' ? 'mt-1' : 'mt-2')}
          role="status"
        >
          {teacherMuted ? mutedNote || w('Muted by teacher — wait to be unmuted') : lockReason}
        </p>
      )}
      {micWaitNote && !rail && (
        <p className="mt-1 w-full text-center text-2xs text-amber-200/90" role="status">
          {micWaitNote}
        </p>
      )}
    </div>
    {micLocked && rail && (
      // Outside the rail (its backdrop-filter would trap position: fixed).
      <p className="control-status-pill" role="status">
        {teacherMuted ? mutedNote || w('Muted by teacher') : lockReason}
      </p>
    )}
    {micWaitNote && rail && (
      <p className={cn('control-status-pill', micLocked && 'is-second')} role="status">
        {micWaitNote}
      </p>
    )}
    </>
  );
}
