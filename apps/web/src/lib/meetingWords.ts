/**
 * Staff meetings (Dec 11) reuse the class screens. In a meeting the host is
 * the "presenter" and the people who join are teachers, so the class words
 * are swapped: teacher → presenter, student(s) → teacher(s), class → meeting.
 * Case is kept ("Class" → "Meeting"). Pure, so tests pin it.
 */
function cased(src: string, word: string): string {
  if (src.length > 1 && src === src.toUpperCase()) return word.toUpperCase();
  return src[0] === src[0]!.toUpperCase() ? word[0]!.toUpperCase() + word.slice(1) : word;
}

// teacher → presenter goes through a marker so the student → teacher step
// below does not turn it back into "presenter".
const MARK: Record<string, string> = { '\u0001': 'presenter', '\u0002': 'Presenter', '\u0003': 'PRESENTER' };

export function meetingText(text: string): string {
  return text
    .replace(/\b(teacher)(?=\b|'s|s\b)/gi, (w: string) => (w === w.toUpperCase() ? '\u0003' : w[0] === 'T' ? '\u0002' : '\u0001'))
    .replace(/\b(student)(s?)\b/gi, (_m, w: string, pl: string) => cased(w, 'teacher') + pl)
    .replace(/\b(class)(es)?\b/gi, (_m, w: string, pl?: string) => cased(w, 'meeting') + (pl ? 's' : ''))
    .replace(/[\u0001-\u0003]/g, (m) => MARK[m]!)
    // There is one presenter: "your presenter" reads oddly.
    .replace(/\b([Yy])our presenter\b/g, (_m, y: string) => (y === 'Y' ? 'The presenter' : 'the presenter'));
}

/** Class text as is, meeting text swapped. */
export function wordsFor(staffMeeting: boolean): (text: string) => string {
  return staffMeeting ? meetingText : (t) => t;
}
