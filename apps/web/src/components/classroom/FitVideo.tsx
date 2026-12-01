'use client';

/**
 * Whole-picture video (Dec 1): the video is fitted inside its box (nothing
 * cropped, e.g. a phone camera held upright in a wide tile), and a blurred,
 * darkened copy of the same video fills the empty space around it.
 *
 * Use `fit-video-fg` on the real video element and put one of these backdrops
 * before it in the same (position: relative; overflow: hidden) box.
 */
import { useEffect, useRef } from 'react';
import { VideoTrack, type TrackReferenceOrPlaceholder } from '@livekit/components-react';
import { cn } from '@/lib/cn';

/** Blurred backdrop for a raw MediaStreamTrack (tiles that attach srcObject themselves). */
export function VideoBackdrop({ mediaTrack, mirror = false }: { mediaTrack: MediaStreamTrack | null | undefined; mirror?: boolean }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!mediaTrack) {
      el.srcObject = null;
      return;
    }
    el.srcObject = new MediaStream([mediaTrack]);
    void el.play().catch(() => {});
    return () => {
      el.srcObject = null;
    };
  }, [mediaTrack]);
  return <video ref={ref} aria-hidden className={cn('fit-video-bg', mirror && 'video-mirror')} autoPlay playsInline muted />;
}

/** Blurred backdrop for a LiveKit track reference. */
export function TrackBackdrop({ trackRef }: { trackRef: TrackReferenceOrPlaceholder }) {
  if (!trackRef.publication?.track) return null;
  return <VideoTrack trackRef={trackRef as Parameters<typeof VideoTrack>[0]['trackRef']} aria-hidden className="fit-video-bg" />;
}
