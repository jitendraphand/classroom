/**
 * Staff meeting chat (Dec 11, owner's rule): a joiner messages only the
 * presenter or the co-presenter, never another joiner. The co-presenter may
 * reply to any joiner (otherwise a message to them could not be answered).
 * Classes are unchanged: a student messages the teacher only.
 */
export function studentDirectAllowed(input: {
  staffMeeting: boolean;
  coPresenterId: string | null;
  senderId: string;
  to: string;
}): boolean {
  if (!input.staffMeeting || !input.to || input.to === input.senderId) return false;
  if (input.to === input.coPresenterId) return true;
  return input.senderId === input.coPresenterId;
}
