/**
 * How many records are stored under a campus, grade or division code (Dec 6):
 * a code still in use cannot become another entry's extra code.
 */
import { campusUsageCounts } from './campusMaster';
import { gradeStore } from './gradeMaster';
import type { CodeKind } from './codeChangeLogic';

export async function codeStoredCount(kind: CodeKind, code: string, grade?: string): Promise<number> {
  if (kind === 'campus') return (await campusUsageCounts())[code] ?? 0;
  const counts = await gradeStore.usageCounts();
  if (kind === 'grade') return counts.grades[code] ?? 0;
  return counts.divisions[`${grade ?? ''}|${code}`] ?? 0;
}
