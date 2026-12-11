/**
 * The /join-teacher page (client-safe; Dec 11). Since scheduling there is no
 * meeting code for joiners: they pick the meeting for their campus from a
 * list, so every meeting's join path is the same page.
 */
export function staffJoinPath(_code?: string): string {
  void _code;
  return '/join-teacher';
}
