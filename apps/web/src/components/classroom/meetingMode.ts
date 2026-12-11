'use client';

import { useSyncExternalStore } from 'react';
import { meetingText } from '@/lib/meetingWords';

/**
 * Is the open room a staff meeting (Dec 11)? Set by the class page once its
 * state says so; read by any class component through useWords() to swap the
 * class words (lib/meetingWords). A module store, not a React context: the
 * class view renders into portals and pop-out windows.
 */
let staff = false;
const subs = new Set<() => void>();

export function setMeetingMode(on: boolean) {
  if (staff === on) return;
  staff = on;
  for (const f of subs) f();
}

export function isMeetingMode(): boolean {
  return staff;
}

const same = (t: string) => t;

/** `w('Leave class')` → "Leave meeting" in a staff meeting, unchanged in a class. */
export function useWords(): (text: string) => string {
  const on = useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => staff,
    () => false
  );
  return on ? meetingText : same;
}
