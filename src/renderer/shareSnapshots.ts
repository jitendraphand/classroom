/**
 * Slide snapshots for students in "Audio only" (web useShareSnapshots and
 * lib/slideSnapshot). While the screen is shared, a still of the shared
 * monitor is checked every SNAPSHOT_CHECK_MS on a 64×36 grey thumbnail and
 * uploaded only when it changed (at most every MIN_UPLOAD_GAP_MS), so a slide
 * that stays up costs nothing after its first picture. The picture comes from
 * the main process (shareSnapshot): it works for the Electron and the native
 * sidecar publish paths alike, and Windows leaves the classroom windows out
 * of it, as from the live share.
 */
import { SNAPSHOT_CHECK_MS, SNAPSHOT_MAX_BYTES, shouldUpload, thumbnailChanged } from '../shared/web/slideSnapshot';
import { desktop } from './bridge';

const THUMB_W = 64;
const THUMB_H = 36;

type Api = (method: string, suffix: string, body?: unknown) => Promise<{ status: number; data: unknown } | null>;
type Crop = { x: number; y: number; w: number; h: number } | null;

async function base64(bytes: Uint8Array): Promise<string> {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export class ShareSnapshots {
  private timer = 0;
  private first = 0;
  private busy = false;
  private sentThumb: Uint8Array | null = null;
  private lastUploadAt = 0;
  private pendingChange = false;
  private running = false;
  private readonly thumb = document.createElement('canvas');

  constructor(private readonly api: Api) {
    this.thumb.width = THUMB_W;
    this.thumb.height = THUMB_H;
  }

  start(crop: () => Crop): void {
    this.stop(false);
    if (!desktop().shareSnapshot) return;
    this.running = true;
    this.sentThumb = null;
    this.pendingChange = false;
    this.timer = window.setInterval(() => void this.check(crop()), SNAPSHOT_CHECK_MS);
    this.first = window.setTimeout(() => void this.check(crop()), 1500);
  }

  /** Share stopped: no stale picture for anyone. */
  stop(clear = true): void {
    if (this.timer) window.clearInterval(this.timer);
    if (this.first) window.clearTimeout(this.first);
    this.timer = 0;
    this.first = 0;
    const was = this.running;
    this.running = false;
    if (clear && was) void this.api('DELETE', '/snapshot').catch(() => undefined);
  }

  private async check(crop: Crop): Promise<void> {
    if (!this.running || this.busy) return;
    this.busy = true;
    try {
      const jpeg = await desktop().shareSnapshot?.(crop);
      if (!jpeg || !this.running) return;
      const blob = new Blob([jpeg as BlobPart], { type: 'image/jpeg' });
      const bmp = await createImageBitmap(blob);
      const ctx = this.thumb.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        bmp.close();
        return;
      }
      ctx.drawImage(bmp, 0, 0, THUMB_W, THUMB_H);
      const data = ctx.getImageData(0, 0, THUMB_W, THUMB_H).data;
      const gray = new Uint8Array(THUMB_W * THUMB_H);
      for (let i = 0, j = 0; j < gray.length; i += 4, j++) gray[j] = (data[i]! * 3 + data[i + 1]! * 6 + data[i + 2]!) / 10;
      const changed = thumbnailChanged(this.sentThumb, gray);
      const now = Date.now();
      if (!shouldUpload({ changed, now, lastUploadAt: this.lastUploadAt, pendingChange: this.pendingChange })) {
        if (changed) this.pendingChange = true; // send it once the gap has passed
        bmp.close();
        return;
      }
      // A photo-like screen can be large: re-encode smaller before giving up.
      let bytes: Uint8Array = jpeg;
      if (bytes.byteLength > SNAPSHOT_MAX_BYTES * 0.9) {
        const full = document.createElement('canvas');
        full.width = bmp.width;
        full.height = bmp.height;
        full.getContext('2d')?.drawImage(bmp, 0, 0);
        const small = await new Promise<Blob | null>((res) => full.toBlob((b) => res(b), 'image/jpeg', 0.45));
        bytes = small ? new Uint8Array(await small.arrayBuffer()) : bytes;
      }
      bmp.close();
      if (bytes.byteLength > SNAPSHOT_MAX_BYTES) return;
      const res = await this.api('POST', '/snapshot', { image: await base64(bytes), type: 'image/jpeg' });
      if (res && res.status < 300) {
        this.lastUploadAt = now;
        this.pendingChange = false;
        this.sentThumb = gray;
      }
    } catch (e) {
      console.warn('slide snapshot', e);
    } finally {
      this.busy = false;
    }
  }
}
