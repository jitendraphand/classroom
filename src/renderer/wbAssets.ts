/**
 * Whiteboard pictures and PDF pages (web lib/whiteboardAssets): uploaded once
 * to the class (`POST /whiteboard/asset`), then referenced as `asset:<id>`.
 * The board in this app draws them from local object URLs: what this PC
 * uploaded is kept, and anything else is fetched once through the main
 * process (the session cookie never reaches the renderer).
 */
import { desktop } from './bridge';

export type WbAssets = {
  upload: (blob: Blob) => Promise<string | null>;
  /** Object URL for an asset id, or null while it loads (the board redraws when it arrives). */
  url: (id: string) => string | null;
};

const ID = /^[A-Za-z0-9_-]{1,80}$/;

export function createWbAssets(code: string): WbAssets {
  const urls = new Map<string, string>();
  const loading = new Set<string>();
  const base = `/api/rooms/${encodeURIComponent(code)}/whiteboard/asset`;
  return {
    async upload(blob) {
      const api = desktop().apiBytes;
      if (!api) return null;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const res = await api('POST', base, bytes, blob.type || 'image/jpeg');
      const id = res.status < 300 && res.data && typeof res.data === 'object' ? (res.data as { id?: unknown }).id : null;
      if (typeof id !== 'string' || !ID.test(id)) return null;
      urls.set(id, URL.createObjectURL(blob));
      return `asset:${id}`;
    },
    url(id) {
      const hit = urls.get(id);
      if (hit) return hit;
      const api = desktop().apiBytes;
      if (!api || !ID.test(id) || loading.has(id)) return null;
      loading.add(id);
      void api('GET', `${base}/${id}`).then((res) => {
        if (res.bytes && res.type) {
          urls.set(id, URL.createObjectURL(new Blob([res.bytes as BlobPart], { type: res.type })));
          // The board repaints on resize: show the picture now.
          window.dispatchEvent(new Event('resize'));
        }
      }).finally(() => loading.delete(id));
      return null;
    },
  };
}
