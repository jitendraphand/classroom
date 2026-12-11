import { loadCampuses } from '@/lib/campusMaster';

/** Active campuses for the /join-teacher form ([] when the list is unavailable). */
export async function activeCampusOptions(): Promise<{ name: string; label: string }[]> {
  try {
    return (await loadCampuses()).filter((c) => c.active).map((c) => ({ name: c.name, label: c.label || c.name }));
  } catch {
    return [];
  }
}
