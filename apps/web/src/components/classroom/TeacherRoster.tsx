'use client';

/**
 * The teacher's roster: one component for the in-class Roster panel and the
 * Roster tab of the share controls window (Dec 1: the same rows, icons and
 * order everywhere): hand badge and order, name with status chips, then the
 * three-state mic, pin, lower hand, annotate pen, spotlight star and Remove
 * (last, two taps). Mute all and search on top.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  IconHand,
  IconHandDown,
  IconMic,
  IconMicLock,
  IconMicOff,
  IconPen,
  IconPin,
  IconScreen,
  IconSearch,
  IconSliders,
  IconStar,
  IconUserMinus,
  IconUsers,
} from '@/components/ui/Icons';
import { cn } from '@/lib/cn';
import { focusLabel, isFocusAlert, type FocusStatus } from '@/lib/focusStatus';
import { handOrder, ordinal } from '@/lib/handOrder';
import { filterPeople } from '@/lib/peopleSearch';
import { ROSTER_PAGE, rosterWindow } from '@/lib/rosterWindow';
import { rosterMicState, type RosterMicState } from '@/lib/speakingRules';
import { MAX_SPOTLIGHTS } from '@/lib/spotlights';
import { micBlockedLabel, micBlockedTitle, type MicBlockKind } from '@/lib/micBlocked';
import { DEFAULT_MIC_RULE, MIC_RULES, MIC_RULE_LABEL, type MicRule } from '@/lib/micRules';
import { useWords } from './meetingMode';

export type TeacherRosterPerson = {
  id: string;
  displayName: string;
  livekitIdentity: string;
  sid?: string | null;
  handRaised?: boolean;
  handRaisedAt?: number | null;
  drawing?: boolean;
  focus?: FocusStatus;
  focusIphone?: boolean;
  /** Dec 10: mic blocked on the student's device (issue kind). */
  micBlocked?: MicBlockKind | null;
  reconnecting?: boolean;
  late?: boolean;
  mutedByTeacher?: boolean;
  camOn?: boolean | null;
  pinned?: boolean;
};

export type TeacherRosterProps = {
  students: TeacherRosterPerson[];
  /** LiveKit identities whose microphone is live. */
  micLiveIds: ReadonlySet<string>;
  /** LiveKit identities the room reports as reconnecting. */
  reconnectingIds: ReadonlySet<string>;
  micLimit: number;
  micQueue: Array<{ id: string; name: string }>;
  /** Spotlighted students, up to MAX_SPOTLIGHTS (Dec 1). */
  spotlights: Array<{ participantId: string; name: string }>;
  /** The whiteboard is open (students may be allowed to annotate it). */
  wbOpen: boolean;
  onMuteAll: () => void;
  onMute: (participantId: string, muted: boolean) => unknown;
  /** Ask an unlocked student to unmute (Dec 3): they get Unmute / Stay muted. */
  onAskUnmute?: (participantId: string) => unknown;
  /** Locked mic: unlock and ask to unmute in one click (Dec 6). */
  onUnlockAsk?: (participantId: string) => unknown;
  /** Students with an unanswered unmute request. */
  askingIds?: ReadonlySet<string>;
  /** Pin, lower hand, annotate and spotlight are the teacher's only (absent for a co-presenter). */
  onPin?: (participantId: string, pinned: boolean) => unknown;
  onLowerHand?: (participantId: string) => unknown;
  onAllowDrawing?: (participantId: string) => unknown;
  onRevokeDrawing?: (participantId: string) => unknown;
  onSpotlight?: (participantId: string, on: boolean) => unknown;
  /**
   * Staff meetings (Dec 11 Part 5): the one co-presenter, and how to choose
   * them (presenter: make / take back; co-presenter: pass the role on).
   */
  coPresenterId?: string | null;
  onCoPresenter?: (participantId: string | null) => unknown;
  /** The co-presenter's own seat: no controls on their own row. */
  selfId?: string | null;
  onRemove: (participantId: string) => unknown;
  /** Class mic rule (Dec 1) and how to change it (settings button beside Mute all). */
  micRule?: MicRule;
  onMicRule?: (rule: MicRule) => unknown;
};

function rosterLabel(p: { displayName: string }): string {
  return p.displayName;
}

export function TeacherRoster({
  students: rosterStudents,
  micLiveIds,
  reconnectingIds,
  micLimit,
  micQueue,
  spotlights,
  wbOpen,
  onMuteAll,
  onMute,
  onAskUnmute,
  onUnlockAsk,
  askingIds,
  onPin,
  onLowerHand,
  onAllowDrawing,
  onRevokeDrawing,
  onSpotlight,
  onRemove,
  micRule = DEFAULT_MIC_RULE,
  onMicRule,
  coPresenterId,
  onCoPresenter,
  selfId,
}: TeacherRosterProps) {
  const w = useWords();
  const [rulesOpen, setRulesOpen] = useState(false);
  // Shown at once; the class state confirms it a moment later.
  const [pendingRule, setPendingRule] = useState<MicRule | null>(null);
  useEffect(() => {
    if (pendingRule && pendingRule === micRule) setPendingRule(null);
  }, [pendingRule, micRule]);
  useEffect(() => {
    if (!pendingRule) return;
    const t = window.setTimeout(() => setPendingRule(null), 8000);
    return () => window.clearTimeout(t);
  }, [pendingRule]);
  const spotIds = new Set(spotlights.map((s) => s.participantId));
  const shownRule = pendingRule ?? micRule;
  const [rosterQuery, setRosterQuery] = useState('');
  // Large classes: a page of rows at a time (lib/rosterWindow).
  const [rosterLimit, setRosterLimit] = useState(ROSTER_PAGE);
  useEffect(() => {
    setRosterLimit(ROSTER_PAGE);
  }, [rosterQuery]);
  const handRank = handOrder(rosterStudents);
  const rosterWin = rosterWindow(filterPeople(rosterStudents, rosterQuery), rosterLimit);
  const shownRoster = rosterWin.shown;
  return (
      <div className="flex h-full min-h-0 flex-col space-y-3 overflow-hidden">
        <div className="flex shrink-0 flex-wrap items-center gap-2" data-no-drag>
          <Button size="sm" variant="warning" onClick={() => onMuteAll()}>
            Mute all
          </Button>
          {onMicRule && (
            <button
              type="button"
              className={cn('roster-rules-btn', rulesOpen && 'is-open')}
              data-testid="roster-mic-rules"
              aria-expanded={rulesOpen}
              onClick={() => setRulesOpen((v) => !v)}
              title="Who can unmute students"
            >
              <IconSliders size={16} />
              Mic settings
            </button>
          )}
        </div>
        {onMicRule && rulesOpen && (
          <fieldset className="roster-rules shrink-0" data-no-drag data-testid="roster-mic-rules-panel">
            <legend className="sr-only">Who can unmute students</legend>
            {MIC_RULES.map((r) => (
              <label key={r} className={cn('roster-rule', shownRule === r && 'is-on')}>
                <input
                  type="radio"
                  name="mic-rule"
                  value={r}
                  checked={shownRule === r}
                  onChange={() => {
                    setPendingRule(r);
                    void onMicRule(r);
                  }}
                />
                <span>
                  {MIC_RULE_LABEL[r]}
                  {r === DEFAULT_MIC_RULE && <span className="roster-rule-default"> (default)</span>}
                </span>
              </label>
            ))}
            <p className="roster-rule-note">Students always join muted. Every new class starts on the default.</p>
          </fieldset>
        )}
        <label className="roster-search shrink-0" data-no-drag>
          <IconSearch size={13} aria-hidden />
          <input
            type="search"
            className="roster-search-input"
            placeholder="Search name or SID…"
            value={rosterQuery}
            onChange={(e) => setRosterQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setRosterQuery('');
            }}
            aria-label={w('Search students')}
          />
          {rosterQuery.trim() && (
            <span className="chat-search-count">
              {shownRoster.length}/{rosterStudents.length}
            </span>
          )}
        </label>
        {(micLimit ?? 0) > 0 && (micQueue?.length ?? 0) > 0 && (
          <div className="shrink-0 rounded-xl border border-white/10 bg-white/[0.03] p-1.5" data-no-drag>
            <h3 className="px-1 text-2xs font-semibold uppercase tracking-wider text-slate-400">Speaking queue</h3>
            <ul className="mt-1 space-y-0.5">
              {micQueue?.map((q) => (
                <li key={q.id} className="flex items-center justify-between gap-2 px-1 py-0.5 text-xs text-slate-100">
                  <span className="min-w-0 truncate">{q.name}</span>
                  <span className="shrink-0 text-[10px] text-amber-200">waiting to speak</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {spotlights.length > 0 && (
          // Who is in the spotlight, at a glance (Dec 3).
          <div className="roster-spot-bar" data-no-drag data-testid="roster-spot-bar">
            <IconStar size={14} fill="currentColor" />
            <span className="min-w-0 flex-1 truncate" title={spotlights.map((s) => s.name).join(', ')}>
              Spotlight {spotlights.length}/{MAX_SPOTLIGHTS}: {spotlights.map((s) => s.name).join(', ')}
            </span>
            <button
              type="button"
              className="roster-spot-clear"
              data-testid="roster-spot-clear"
              onClick={() => {
                for (const s of spotlights) void onSpotlight?.(s.participantId, false);
              }}
            >
              Clear all
            </button>
          </div>
        )}
        <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto" data-no-drag>
          {rosterStudents.length === 0 && (
            <EmptyState
              icon={<IconUsers size={22} />}
              title={w('No students yet')}
              description={w('Admitted students will show up in this roster.')}
              className="py-6"
            />
          )}
          {rosterStudents.length > 0 && shownRoster.length === 0 && (
            <li className="py-4 text-center text-2xs text-slate-400">No student matches “{rosterQuery.trim()}”.</li>
          )}
          {shownRoster.map((p) => {
            const raised = !!p.handRaised;
            const spot = spotIds.has(p.id);
            const focus = focusLabel(p.focus, p.focusIphone);
            const micBlock = micBlockedLabel(p.micBlocked);
            const isCo = !!coPresenterId && p.id === coPresenterId;
            const isSelf = !!selfId && p.id === selfId;
            return (
              <li
                key={p.id}
                className={cn('roster-row', (raised || p.drawing) && 'roster-row-raised', spot && 'roster-row-spot')}
                data-spotlight={spot ? '1' : undefined}
                title={rosterLabel(p)}
              >
                {p.drawing && (
                  <span className="roster-hand text-sky-300" title="Annotating the whiteboard" aria-label="Annotating the whiteboard">
                    <IconPen size={13} />
                  </span>
                )}
                {raised && (
                  <span
                    className="roster-hand-badge"
                    data-testid="roster-hand"
                    title={`Hand raised (${ordinal(handRank.get(p.id) ?? 1)})`}
                    aria-label={`Hand raised, ${ordinal(handRank.get(p.id) ?? 1)}`}
                  >
                    <IconHand size={12} />
                    {handRank.get(p.id) ?? ''}
                  </span>
                )}
                <Avatar name={p.displayName} size="xs" />
                {/* Name with its status labels underneath (Nov 29), so the
                    name keeps its room and the row icons always fit. */}
                <span className="roster-main">
                  <span className="roster-name" title={p.displayName}>{p.displayName}</span>
                  {(isCo || spot || focus || micBlock || reconnectingIds.has(p.livekitIdentity) || p.reconnecting || p.late) && (
                    <span className="roster-chips">
                      {isCo && (
                        <span className="roster-chip roster-chip-spot" data-testid="roster-co-tag" title="Co-presenter: shares the screen and runs mics">
                          Co-presenter{isSelf ? ' (you)' : ''}
                        </span>
                      )}
                      {spot && (
                        <span className="roster-chip roster-chip-spot" data-testid="roster-spot-tag" title="In the spotlight">
                          ★ Spotlight
                        </span>
                      )}
                      {focus && (
                        <span
                          className={cn('roster-chip', isFocusAlert(p.focus) ? 'roster-chip-warn' : '')}
                          title={focus}
                        >
                          {focus}
                        </span>
                      )}
                      {micBlock && (
                        <span className="roster-chip roster-chip-warn" data-testid="roster-mic-blocked" title={micBlockedTitle(p.micBlocked)}>
                          {micBlock}
                        </span>
                      )}
                      {(reconnectingIds.has(p.livekitIdentity) || p.reconnecting) && (
                        <span className="roster-chip roster-chip-warn" title="Reconnecting">
                          Reconnecting
                        </span>
                      )}
                      {p.late && <span className="roster-chip roster-chip-red">Late</span>}
                    </span>
                  )}
                </span>
                {!isSelf && (
                <span className="roster-actions">
                  {onCoPresenter && (
                    <RosterIconButton
                      label={
                        isCo
                          ? `Take the co-presenter role back from ${p.displayName}`
                          : selfId
                            ? `Pass the co-presenter role to ${p.displayName} (you stop being co-presenter)`
                            : coPresenterId
                              ? `Make ${p.displayName} co-presenter instead (one at a time)`
                              : `Make ${p.displayName} co-presenter (share screen, run mics, remove people)`
                      }
                      tone={isCo ? 'on' : 'plain'}
                      pressed={isCo}
                      testId="roster-co-presenter"
                      onClick={() => void onCoPresenter(isCo ? null : p.id)}
                    >
                      <IconScreen size={ROSTER_ICON_SM} />
                    </RosterIconButton>
                  )}
                  {!isCo && (() => {
                    // Three states (Nov 25): locked · allowed (mic off) · live.
                    const mic = rosterMicState({
                      name: p.displayName,
                      mutedByTeacher: !!p.mutedByTeacher,
                      micLive: micLiveIds.has(p.livekitIdentity),
                      camOn: p.camOn,
                      rule: shownRule,
                      asking: askingIds?.has(p.id),
                    });
                    return (
                      <RosterIconButton
                        label={mic.label}
                        tone={mic.state}
                        pressed={mic.state !== 'locked'}
                        disabled={mic.disabled}
                        testId={`roster-mic-${mic.state}`}
                        onClick={() => void (mic.action === 'ask' ? onAskUnmute?.(p.id) : mic.action === 'allow' ? (onUnlockAsk ? onUnlockAsk(p.id) : onMute(p.id, false)) : onMute(p.id, true))}
                      >
                        {mic.state === 'locked' ? (
                          <IconMicLock size={ROSTER_ICON} />
                        ) : mic.state === 'allowed' ? (
                          <IconMicOff size={ROSTER_ICON} />
                        ) : (
                          <IconMic size={ROSTER_ICON} />
                        )}
                      </RosterIconButton>
                    );
                  })()}
                  {onPin && (
                  <RosterIconButton
                    label={p.pinned ? `Unpin ${p.displayName}'s video` : `Pin ${p.displayName}'s video`}
                    tone={p.pinned ? 'on' : 'plain'}
                    pressed={!!p.pinned}
                    onClick={() => void onPin(p.id, !p.pinned)}
                  >
                    <IconPin size={ROSTER_ICON_SM} />
                  </RosterIconButton>
                  )}
                  {raised && onLowerHand && (
                    <RosterIconButton
                      label={`Lower ${p.displayName}'s hand`}
                      tone="warn"
                      onClick={() => void onLowerHand(p.id)}
                    >
                      <IconHandDown size={ROSTER_ICON} />
                    </RosterIconButton>
                  )}
                  {/* Annotation is the teacher's choice (Nov 27): students cannot ask. */}
                  {onAllowDrawing && onRevokeDrawing && (
                  <RosterIconButton
                    label={
                      p.drawing
                        ? `Stop ${p.displayName} annotating`
                        : wbOpen
                          ? `Let ${p.displayName} annotate the whiteboard`
                          : 'Open the whiteboard to let students annotate'
                    }
                    tone={p.drawing ? 'on' : 'plain'}
                    pressed={!!p.drawing}
                    disabled={!p.drawing && !wbOpen}
                    testId="roster-annotate"
                    onClick={() => void (p.drawing ? onRevokeDrawing(p.id) : onAllowDrawing(p.id))}
                  >
                    <IconPen size={ROSTER_ICON_SM} />
                  </RosterIconButton>
                  )}
                  {onSpotlight && (
                  <RosterIconButton
                    label={
                      spotIds.has(p.id)
                        ? `Stop spotlight on ${p.displayName}`
                        : spotlights.length >= MAX_SPOTLIGHTS
                          ? `Up to ${MAX_SPOTLIGHTS} students can be in the spotlight`
                          : `Spotlight ${p.displayName} (shown large to the class)`
                    }
                    tone={spotIds.has(p.id) ? 'on' : 'plain'}
                    pressed={spotIds.has(p.id)}
                    disabled={!spotIds.has(p.id) && spotlights.length >= MAX_SPOTLIGHTS}
                    onClick={() => void onSpotlight(p.id, !spotIds.has(p.id))}
                  >
                    <IconStar size={ROSTER_ICON_SM} fill={spotIds.has(p.id) ? 'currentColor' : undefined} />
                  </RosterIconButton>
                  )}
                  {/* Last on the row (Nov 29), as a symbol, two taps. */}
                  <RemoveStudentButton name={p.displayName} onRemove={() => void onRemove(p.id)} />
                </span>
                )}
              </li>
            );
          })}
          {rosterWin.hidden > 0 && (
            <li>
              <button type="button" className="roster-more" data-testid="roster-more" onClick={() => setRosterLimit((n) => n + ROSTER_PAGE)}>
                Show {rosterWin.next} more ({rosterWin.hidden} not shown; search finds anyone)
              </button>
            </li>
          )}
        </ul>
      </div>
  );
}

/** How long the armed Remove waits for the second tap. */
export const REMOVE_ARM_MS = 4000;

/**
 * Remove a student from the class: a symbol at the end of the roster row.
 * First tap arms it (solid red, "Tap again to remove"), a second tap within
 * REMOVE_ARM_MS removes; otherwise it disarms. One stray tap never removes.
 */
function RemoveStudentButton({ name, onRemove }: { name: string; onRemove: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), REMOVE_ARM_MS);
    return () => window.clearTimeout(t);
  }, [armed]);
  return (
    <RosterIconButton
      label={armed ? `Tap again to remove ${name} from the class` : `Remove ${name} from the class`}
      tone={armed ? 'armed' : 'danger'}
      testId={armed ? 'roster-remove-armed' : 'roster-remove'}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onRemove();
      }}
    >
      <IconUserMinus size={ROSTER_ICON} />
    </RosterIconButton>
  );
}

/** Roster row icon size (Dec 1: about 25% bigger than before). */
export const ROSTER_ICON = 17;
export const ROSTER_ICON_SM = 16;

/** Small square icon button for roster rows, with tooltip and aria-label. */
/**
 * Tone classes written out in full: Tailwind keeps only class names it can see
 * in the source, so a built-up `roster-icon-btn-${tone}` lost every colour in
 * production (spotlight star, mic states, Remove), Dec 2.
 */
export const ROSTER_TONE_CLASS: Record<Exclude<RosterTone, 'plain'>, string> = {
  warn: 'roster-icon-btn-warn',
  on: 'roster-icon-btn-on',
  danger: 'roster-icon-btn-danger',
  armed: 'roster-icon-btn-armed',
  locked: 'roster-icon-btn-locked',
  allowed: 'roster-icon-btn-allowed',
  live: 'roster-icon-btn-live',
};
type RosterTone = 'plain' | 'warn' | 'on' | 'danger' | 'armed' | RosterMicState;

function RosterIconButton({
  label,
  onClick,
  children,
  tone = 'plain',
  pressed,
  disabled,
  testId,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  tone?: RosterTone;
  pressed?: boolean;
  /** Greyed out; the label is the tooltip that says why (e.g. "Camera must be on"). */
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      className={cn('roster-icon-btn', tone !== 'plain' && ROSTER_TONE_CLASS[tone], disabled && 'cursor-not-allowed opacity-40')}
      onClick={disabled ? undefined : onClick}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      aria-disabled={disabled || undefined}
      data-testid={testId}
    >
      {children}
    </button>
  );
}
