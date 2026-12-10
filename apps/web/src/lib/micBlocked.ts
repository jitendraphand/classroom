/**
 * Dec 10 (Part 2): a student's microphone is blocked on their device.
 *
 * The Dec 9 logs had 218 students join with the mic denied (161 on Android
 * Chrome). Each saw "Microphone blocked: tap to fix", but the teacher saw only
 * a student who never spoke after being unmuted. The student's page now
 * reports the block (and its clearing) over HTTP; the teacher reads it from
 * /state and sees a "Mic blocked" mark on the roster row and video tile.
 *
 * HTTP, not LiveKit: students hold no data or metadata publish grants.
 */
import type { MediaErrorKind } from './permissions';

/** The issue kinds a student can report (lib/permissions MediaErrorKind). */
export const MIC_BLOCK_KINDS = ['denied', 'needs-gesture', 'not-found', 'in-use', 'insecure', 'unsupported', 'unknown'] as const satisfies readonly MediaErrorKind[];
export type MicBlockKind = (typeof MIC_BLOCK_KINDS)[number];

export function parseMicBlockKind(v: unknown): MicBlockKind | null {
  return typeof v === 'string' && (MIC_BLOCK_KINDS as readonly string[]).includes(v) ? (v as MicBlockKind) : null;
}

/** Stored value in the Redis hash (participant id → JSON). */
export function encodeMicBlocked(kind: MicBlockKind, now: number): string {
  return JSON.stringify({ k: kind, t: now });
}

export function decodeMicBlocked(raw: string | null | undefined): MicBlockKind | null {
  if (!raw) return null;
  try {
    return parseMicBlockKind((JSON.parse(raw) as { k?: unknown }).k);
  } catch {
    return null;
  }
}

/** Teacher-facing chip text. */
export function micBlockedLabel(kind: MicBlockKind | null | undefined): string | null {
  if (!kind) return null;
  if (kind === 'in-use') return 'Mic busy';
  if (kind === 'not-found') return 'No mic';
  if (kind === 'needs-gesture') return 'Mic not allowed';
  return 'Mic blocked';
}

/** Longer tooltip: what it means and what the teacher can do. */
export function micBlockedTitle(kind: MicBlockKind | null | undefined): string {
  if (kind === 'in-use') return 'Another app is using this student’s microphone. They see steps to fix it; ask them in chat to close the other app.';
  if (kind === 'not-found') return 'This student’s device has no working microphone. They can still use chat and raise a hand.';
  if (kind === 'needs-gesture') return 'This student has not allowed the microphone yet. They see an "Allow microphone" button.';
  return 'This student’s browser or device blocks the microphone, so unmuting them will not be heard. They see steps to fix it; ask them in chat.';
}
