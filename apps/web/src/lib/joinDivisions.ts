/**
 * Client-safe helper for the join form (joinClassForm.ts uses node:crypto).
 * Dec 3: divisions belong to a grade on given campuses.
 */

/** The grade's divisions on the chosen campus (all of them until a campus is chosen). */
export function divisionsForCampus<T extends { campuses?: string[] }>(list: readonly T[], campus: string): T[] {
  return list.filter((d) => !campus || !d.campuses?.length || d.campuses.includes(campus));
}
