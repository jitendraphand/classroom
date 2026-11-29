/**
 * Lip sync on desktops (Nov 29). Noise removal delays the microphone before it
 * is sent (measured: RNNoise ~45 ms, GTCRN ~100 ms, voice focus ~25 ms more),
 * and the receiving browser cannot see that delay: its sync aligns capture
 * timestamps, and the processed audio is stamped after processing. So the
 * camera is held back by the same amount here, before it is sent.
 *
 * Chrome / Edge only (MediaStreamTrackProcessor + MediaStreamTrackGenerator);
 * elsewhere the camera goes out as it is. Phones and tablets never run the
 * noise-removal graph, so they never need this.
 */

/** How many frames may wait at most (30 fps × ~0.5 s). */
const MAX_QUEUE = 16;

type ProcessorCtor = new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> };
type GeneratorCtor = new (init: { kind: 'video' }) => MediaStreamTrack & { writable: WritableStream<VideoFrame> };

export function videoDelaySupported(): boolean {
  const g = globalThis as unknown as { MediaStreamTrackProcessor?: ProcessorCtor; MediaStreamTrackGenerator?: GeneratorCtor };
  return typeof g.MediaStreamTrackProcessor === 'function' && typeof g.MediaStreamTrackGenerator === 'function';
}

/** Frames whose time has come: held for `delayMs` after they arrived (pure, unit-tested). */
export function dueFrames<T extends { at: number }>(queue: T[], now: number, delayMs: number): number {
  let n = 0;
  while (n < queue.length && queue[n]!.at + Math.max(0, delayMs) <= now) n++;
  return n;
}

/**
 * A copy of `input` that plays `delayMs()` later (read on every frame, so a
 * change of noise-removal mode applies at once). Returns null where the
 * browser cannot process frames. Stops reading `input` once the returned
 * track is stopped or `input` ends.
 */
export function delayedVideoTrack(input: MediaStreamTrack, delayMs: () => number): MediaStreamTrack | null {
  if (!videoDelaySupported()) return null;
  const g = globalThis as unknown as { MediaStreamTrackProcessor: ProcessorCtor; MediaStreamTrackGenerator: GeneratorCtor };
  const processor = new g.MediaStreamTrackProcessor({ track: input });
  const generator = new g.MediaStreamTrackGenerator({ kind: 'video' });
  const reader = processor.readable.getReader();
  const writer = generator.writable.getWriter();
  const queue: { frame: VideoFrame; at: number }[] = [];
  let done = false;

  const finish = () => {
    if (done) return;
    done = true;
    clearInterval(timer);
    for (const q of queue.splice(0)) q.frame.close();
    void reader.cancel().catch(() => undefined);
    void writer.close().catch(() => undefined);
    try {
      input.stop();
    } catch {
      /* already stopped */
    }
  };

  const flush = () => {
    if (done) return;
    if (generator.readyState === 'ended' || input.readyState === 'ended') return finish();
    const n = dueFrames(queue, performance.now(), delayMs());
    for (const q of queue.splice(0, n)) {
      writer.write(q.frame).catch(() => {
        q.frame.close();
        finish();
      });
    }
  };
  const timer = setInterval(flush, 5);

  void (async () => {
    try {
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end || done) {
          value?.close();
          break;
        }
        queue.push({ frame: value, at: performance.now() });
        // Never pile up (a stalled encoder): drop the oldest waiting frames.
        while (queue.length > MAX_QUEUE) queue.shift()!.frame.close();
        flush();
      }
    } catch {
      /* input ended */
    }
    finish();
  })();

  return generator;
}
