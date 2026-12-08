/**
 * Resume guard (Dec 9, Part G).
 *
 * On a short network drop LiveKit first tries a "resume": the client sends
 * its whole session state (both session descriptions) in one signal message.
 * LiveKit refuses any signal message over 2 MiB. Each m-line costs ~6.4 KB
 * (offer ~4.7 KB + answer ~1.7 KB). There is one per track received now, and
 * ended tracks can leave theirs behind. On Dec 8 one teacher's state held
 * 341 m-lines (124 live subscriptions + 215 dead), 2.18 MB, so every resume
 * failed and the teacher dropped out of the class (12 of 50 drops).
 *
 * Part G stops most of that growth (no republish on page turns or phone
 * mutes). This is the backstop: once a connection's descriptions get big,
 * the NEXT drop goes straight to the app's own rejoin (fresh, small session)
 * instead of a resume that would fail. Nothing happens while the connection
 * is fine. LiveKit's built-in full reconnect is not used: in local tests
 * it lost the teacher mic, and once the teacher.
 */

/** ~6.4 KB per m-line: 200 m-lines ≈ 1.3 MB, well under 2 MiB (limit ≈ 320). */
export const RESUME_MLINE_LIMIT = 200;

export function tooBigToResume(mLines: number, limit = RESUME_MLINE_LIMIT): boolean {
  return Number.isFinite(mLines) && mLines >= limit;
}

type TransportLike = { getTransceivers?: () => unknown[] } | undefined;
type EngineLike = {
  pcManager?: { publisher?: TransportLike; subscriber?: TransportLike };
};

/** m-lines across both peer connections (0 when LiveKit internals are unavailable). */
export function sessionMLines(engine: EngineLike | undefined | null): number {
  const pc = engine?.pcManager;
  const count = (t: TransportLike) => {
    try {
      return t?.getTransceivers?.().length ?? 0;
    } catch {
      return 0;
    }
  };
  return count(pc?.publisher) + count(pc?.subscriber);
}
