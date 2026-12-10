'use client';

/**
 * Controls on every video tile (Dec 6, #111 #112 #116): raised hand, camera,
 * chat and mic, in one row in the tile's corner. The class page provides,
 * per participant, what each sign shows and what a tap does
 * (TileControlsProvider); without a provider (or for someone it does not
 * know) the row only shows the mic state, as before.
 *
 * - Teacher, on a student's tile: mic = the roster's mic button (unlock →
 *   ask to unmute → mute); chat = private chat with them; hand = lower it;
 *   camera off = ask them to turn it on (they decide).
 * - Teacher, own tile: mic = mute / unmute yourself.
 * - Student, own tile: mic = their mic button; other tiles: display only.
 */
import { createContext, useContext, type ReactNode } from 'react';
import { IconChat, IconHand, IconCam, IconCamOff } from '@/components/ui/Icons';
import { cn } from '@/lib/cn';
import { MicBadge, useMicView } from './MicBadge';

export type TileAction = { label: string; onClick?: () => void; disabled?: boolean; pending?: boolean };
export type TileView = {
  mic?: TileAction & { tone?: 'locked' | 'allowed' | 'live' };
  chat?: TileAction;
  hand?: TileAction;
  /** Camera sign; `on` from the server when the class page knows it. */
  cam?: TileAction & { on: boolean };
  /** Teacher view (Dec 10): the student's mic is blocked on their device; the tooltip text. */
  micBlocked?: string;
};

type Resolver = (identity: string) => TileView | null;
const Ctx = createContext<Resolver | null>(null);

export function TileControlsProvider({ value, children }: { value: Resolver; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function stop(e: { stopPropagation: () => void }) {
  // Tiles are dragged / clicked as a whole: a tap on a control is only the control.
  e.stopPropagation();
}

/** The control row for one tile. `identity` null hides it. */
export function TileBar({ identity, large = false, className }: { identity: string | null | undefined; large?: boolean; className?: string }) {
  const resolve = useContext(Ctx);
  const live = useMicView(identity);
  if (!identity) return null;
  const v = resolve?.(identity) ?? null;
  const camOn = v?.cam ? v.cam.on : live.cam;
  const sz = large ? 16 : 13;
  // Top-left: chat and raised hand (the corner opposite the mic, #112);
  // bottom-right: camera and mic. Top-right stays for the pin button.
  return (
    <>
      {(v?.chat || v?.hand) && (
        <div className={cn('tile-bar tile-bar-tl', large && 'tile-bar-lg')} data-testid="tile-bar-top" data-identity={identity} onPointerDown={stop} onMouseDown={stop} onClick={stop}>
          {v?.chat && (
            <TileButton testId="tile-chat" action={v.chat}>
              <IconChat size={sz} />
            </TileButton>
          )}
          {v?.hand && (
            <TileButton testId="tile-hand" action={v.hand} className="tile-btn-hand">
              <IconHand size={sz} />
            </TileButton>
          )}
        </div>
      )}
      <div
        className={cn('tile-bar', large && 'tile-bar-lg', className)}
        data-testid="tile-bar"
        data-identity={identity}
        onPointerDown={stop}
        onMouseDown={stop}
        onClick={stop}
      >
        <TileButton
          testId="tile-cam"
          action={v?.cam ?? { label: camOn ? 'Camera on' : 'Camera off' }}
          className={cn(camOn ? 'tile-btn-on' : 'tile-btn-off')}
          data-cam={camOn ? 'on' : 'off'}
        >
          {camOn ? <IconCam size={sz} /> : <IconCamOff size={sz} />}
        </TileButton>
        {v?.micBlocked && (
          <span
            className="tile-mic-blocked grid h-[18px] min-w-[18px] place-items-center rounded-full bg-amber-400 px-1 text-[11px] font-bold leading-none text-slate-900"
            role="img"
            aria-label={v.micBlocked}
            title={v.micBlocked}
            data-testid="tile-mic-blocked"
          >
            !
          </span>
        )}
        <MicBadge
          identity={identity}
          className={cn('mic-badge-inline', large && 'mic-badge-lg')}
          onClick={v?.mic?.onClick}
          label={v?.mic?.label}
          disabled={v?.mic?.disabled}
          tone={v?.mic?.tone}
        />
      </div>
    </>
  );
}

function TileButton({
  action,
  children,
  className,
  testId,
  ...rest
}: {
  action: TileAction;
  children: ReactNode;
  className?: string;
  testId: string;
  'data-cam'?: string;
}) {
  const cls = cn('tile-btn', action.pending && 'is-pending', className);
  if (!action.onClick) {
    return (
      <span className={cls} role="img" aria-label={action.label} title={action.label} data-testid={testId} {...rest}>
        {children}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={cn(cls, 'is-action')}
      aria-label={action.label}
      title={action.label}
      disabled={action.disabled}
      data-testid={testId}
      onClick={(e) => {
        e.stopPropagation();
        action.onClick?.();
      }}
      {...rest}
    >
      {children}
    </button>
  );
}
