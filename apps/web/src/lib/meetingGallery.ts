/**
 * Staff meeting gallery (Dec 11 Part 6): in a staff meeting everyone sees
 * everyone, camera on or off. Pure, so the order is unit-tested
 * (tests/dec11staff.test.ts) and shared by the joiner gallery and the
 * presenter's video panel.
 *
 * Order: presenter, co-presenter, who is speaking (most recent speaker
 * first, as LiveKit reports them), yourself, then everyone else by name.
 */
import { naturalCompare } from './naturalSort';

export type GalleryPerson = { identity: string; name: string };

export function meetingGalleryOrder(input: {
  people: readonly GalleryPerson[];
  presenters: readonly string[];
  coPresenter?: string | null;
  speaking?: readonly string[];
  self?: string | null;
}): GalleryPerson[] {
  const byId = new Map(input.people.map((p) => [p.identity, p]));
  const out: GalleryPerson[] = [];
  const add = (id: string | null | undefined) => {
    if (!id) return;
    const p = byId.get(id);
    if (p && !out.includes(p)) out.push(p);
  };
  input.presenters.forEach(add);
  add(input.coPresenter);
  (input.speaking ?? []).forEach(add);
  add(input.self);
  const rest = input.people
    .filter((p) => !out.includes(p))
    .sort((a, b) => naturalCompare(a.name, b.name) || naturalCompare(a.identity, b.identity));
  return [...out, ...rest];
}

/** Tiles per page: filling the stage, or in the small float while something is shared. */
export function galleryPageSize(mode: 'fill' | 'float', phone: boolean): number {
  if (mode === 'fill') return phone ? 4 : 9;
  return phone ? 2 : 4;
}

/** Grid columns for `n` tiles filling the stage. */
export function galleryColumns(n: number, phone: boolean): number {
  if (n <= 1) return 1;
  if (phone) return n <= 2 ? 1 : 2;
  if (n <= 4) return 2;
  return 3;
}
