/**
 * Spotlight (Dec 1): up to MAX_SPOTLIGHTS students at once whose cameras the
 * whole class sees, in the order the teacher picked them. Stored in Redis as
 * comma-separated participant ids (an older single id reads as a list of one).
 */
export const MAX_SPOTLIGHTS = 4;
export const SPOTLIGHT_FULL = `Up to ${MAX_SPOTLIGHTS} students can be in the spotlight. Remove one first.`;

export function parseSpotlights(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const id of raw.split(',').map((s) => s.trim())) if (id && !out.includes(id)) out.push(id);
  return out.slice(0, MAX_SPOTLIGHTS);
}

export function formatSpotlights(ids: readonly string[]): string {
  return ids.join(',');
}

/** Add or remove one student. `full` when adding a 5th. */
export function toggleSpotlight(cur: readonly string[], id: string, on: boolean): { next: string[]; full: boolean } {
  const has = cur.includes(id);
  if (!on) return { next: cur.filter((x) => x !== id), full: false };
  if (has) return { next: [...cur], full: false };
  if (cur.length >= MAX_SPOTLIGHTS) return { next: [...cur], full: true };
  return { next: [...cur, id], full: false };
}
