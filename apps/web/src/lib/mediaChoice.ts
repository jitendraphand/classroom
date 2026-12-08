/**
 * The person's own mic / camera choice for one class, kept across rejoins in
 * this tab (Dec 9, Part G).
 *
 * A rejoin (network drop, stuck reconnect, too-big session) mounts the class
 * view again, and its state used to fall back to the defaults: the teacher's
 * camera went OFF and a self-muted teacher came back UNMUTED. Now the last
 * choice is restored.
 *
 * Privacy: a student's microphone always comes back off (students join
 * muted, and nobody but the student switches it on). Only the camera choice
 * is restored for students.
 *
 * Memory first (survives the remount); sessionStorage as well, so a reload
 * of this tab keeps the teacher's choice. Nothing leaves the browser.
 */
export type MediaChoice = { mic: boolean; cam: boolean };

const mem = new Map<string, MediaChoice>();
const storeKey = (code: string) => `egk.media.${code}`;

export function rememberMediaChoice(code: string, choice: MediaChoice): void {
  mem.set(code, { ...choice });
  try {
    sessionStorage.setItem(storeKey(code), JSON.stringify(choice));
  } catch {
    /* storage blocked: memory still works for rejoins */
  }
}

export function recallMediaChoice(code: string): MediaChoice | null {
  const m = mem.get(code);
  if (m) return m;
  try {
    const raw = sessionStorage.getItem(storeKey(code));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<MediaChoice>;
    if (typeof v?.mic !== 'boolean' || typeof v?.cam !== 'boolean') return null;
    return { mic: v.mic, cam: v.cam };
  } catch {
    return null;
  }
}

/** The class ended: the next class on this (permanent) code starts fresh. */
export function forgetMediaChoice(code: string): void {
  mem.delete(code);
  try {
    sessionStorage.removeItem(storeKey(code));
  } catch {
    /* storage blocked */
  }
}

/** Initial mic / camera for a (re)mounted class view. */
export function initialMedia(isTeacher: boolean, recalled: MediaChoice | null): MediaChoice {
  if (isTeacher) return { mic: recalled?.mic ?? true, cam: recalled?.cam ?? false };
  // Students: mic always off on (re)join; camera as they left it.
  return { mic: false, cam: recalled?.cam ?? true };
}
