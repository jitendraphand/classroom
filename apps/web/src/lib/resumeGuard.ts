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

/**
 * Dec 10 (Part 6): the m-line estimate was not enough. On Dec 9, 6 teacher
 * and 2 admin resumes went over 2 MiB with only 66–159 tracks: per-m-line
 * size varies (codecs, simulcast, ICE candidates), so 200 m-lines never
 * tripped. The real measure is the bytes of the session descriptions the
 * resume will carry (local + remote of both peer connections). 1.2 MB
 * leaves room for the rest of the message (track list, data channels,
 * JSON / protobuf overhead) under LiveKit's 2 MiB cap.
 */
export const RESUME_SDP_BYTE_LIMIT = 1_200_000;

/**
 * Too big when the measured description bytes reach the byte limit, or (as a
 * fallback when bytes are unavailable) the m-line count reaches its limit.
 */
export function tooBigToResume(
  mLines: number,
  limit = RESUME_MLINE_LIMIT,
  sdpBytes = 0,
  byteLimit = RESUME_SDP_BYTE_LIMIT,
): boolean {
  if (Number.isFinite(sdpBytes) && sdpBytes >= byteLimit) return true;
  return Number.isFinite(mLines) && mLines >= limit;
}

type Desc = { sdp?: string } | null | undefined;
type TransportLike =
  | {
      getTransceivers?: () => unknown[];
      getLocalDescription?: () => Desc;
      getRemoteDescription?: () => Desc;
    }
  | undefined;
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

/**
 * Bytes of the session descriptions a resume would send: local and remote
 * descriptions of both peer connections (0 when unavailable). SDP is ASCII,
 * so string length is the byte count.
 */
export function sessionSdpBytes(engine: EngineLike | undefined | null): number {
  const pc = engine?.pcManager;
  const len = (f: (() => Desc) | undefined, t: TransportLike) => {
    try {
      const v = f?.call(t)?.sdp;
      return typeof v === 'string' ? v.length : 0;
    } catch {
      return 0;
    }
  };
  const both = (t: TransportLike) => len(t?.getLocalDescription, t) + len(t?.getRemoteDescription, t);
  return both(pc?.publisher) + both(pc?.subscriber);
}

/** One measurement: m-lines, description size in KB, and the verdict. */
export function measureSession(engine: EngineLike | undefined | null): { mlines: number; kb: number; big: boolean } {
  const mlines = sessionMLines(engine);
  const bytes = sessionSdpBytes(engine);
  return { mlines, kb: Math.round(bytes / 1024), big: tooBigToResume(mlines, RESUME_MLINE_LIMIT, bytes) };
}
