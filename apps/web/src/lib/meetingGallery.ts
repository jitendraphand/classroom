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

/**
 * Dec 14: a person pinned in the gallery (this device only) keeps a tile on
 * every page, first; the others are paged around them.
 */
export function galleryPage<T extends GalleryPerson>(input: {
  ordered: readonly T[];
  pinned: readonly string[];
  /** Tiles per page (galleryPageSize). */
  size: number;
  page: number;
}): { shown: T[]; page: number; pages: number } {
  const size = Math.max(1, Math.floor(input.size));
  const pinSet = new Set(input.pinned);
  const pins = input.ordered.filter((p) => pinSet.has(p.identity)).slice(0, Math.max(0, size - 1));
  const rest = input.ordered.filter((p) => !pins.includes(p));
  const per = size - pins.length;
  const pages = Math.max(1, Math.ceil(rest.length / per));
  const page = Math.min(Math.max(0, Math.floor(input.page)), pages - 1);
  return { shown: [...pins, ...rest.slice(page * per, page * per + per)], page, pages };
}
