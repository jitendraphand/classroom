/**
 * A whiteboard document plus its change feed, and the packet handling shared
 * by every side (teacher host, student viewer, admin preview).
 */
import { decodeSnapshot, encodeSnapshot } from './codec';
import { applyOp, ChunkAssembler, decodePacket, emptyDoc, encodePacket, LaserTrail, TYPING_STALE_MS, typingFromPacket, type Doc, type LiveTyping, type Op, type Packet } from './model';

/** A stroke counts as growing for this long after its last points. */
export const HOT_MS = 1500;

export class WhiteboardSession {
  doc: Doc;
  version = 0;
  /** True once we have the teacher's state (snapshot or teacher-created). */
  ready: boolean;
  /**
   * Bumped by every change except `pts` (points appended to a growing
   * stroke). The renderer keeps the rest of the page in a cached layer while
   * only strokes in `hot` grow (round 6: whiteboard CPU).
   */
  structVersion = 0;
  /** Stroke id → last time (ms) it received points. */
  readonly hot = new Map<string, number>();
  private listeners = new Set<() => void>();
  private chunks = new ChunkAssembler();
  /** Teacher's laser pointer (not part of the document; separate listeners, no board re-render). */
  readonly laser = new LaserTrail();
  private laserListeners = new Set<() => void>();
  /** Text boxes others are typing in right now (author → preview). Not part of the document. */
  readonly typing = new Map<string, LiveTyping>();

  constructor(doc?: Doc, ready = !!doc) {
    this.doc = doc ?? emptyDoc();
    this.ready = ready;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onLaser(fn: () => void): () => void {
    this.laserListeners.add(fn);
    return () => this.laserListeners.delete(fn);
  }

  /** Laser points (page units) from the teacher's pointer or a `laser` packet. */
  addLaser(pts: number[], now = Date.now()) {
    this.laser.add(pts, now);
    this.laserListeners.forEach((fn) => fn());
  }

  /** Set or clear one author's live text (null = their box closed). Repaints like the laser. */
  setTyping(by: string, t: LiveTyping | null) {
    if (t) this.typing.set(by, t);
    else if (!this.typing.delete(by)) return;
    this.laserListeners.forEach((fn) => fn());
  }

  /** Live texts on page `pageId`, dropping stale ones. */
  typingOn(pageId: string, now = Date.now()): LiveTyping[] {
    const out: LiveTyping[] = [];
    for (const [by, t] of this.typing) {
      if (now - t.at > TYPING_STALE_MS) this.typing.delete(by);
      else if (t.p === pageId) out.push(t);
    }
    return out;
  }

  private emit() {
    this.version++;
    this.listeners.forEach((fn) => fn());
  }

  apply(ops: Op[], now = Date.now()): boolean {
    let changed = false;
    let structural = false;
    for (const op of ops) {
      if (!applyOp(this.doc, op)) continue;
      changed = true;
      if (op.k === 'pts') this.hot.set(op.id, now);
      // Scrolling moves the view, not the drawing: the cached layer is keyed by the view anyway.
      else if (op.k !== 'view') structural = true;
    }
    if (structural) this.structVersion++;
    if (changed) this.emit();
    return changed;
  }

  /** Strokes that grew within `ms` (they are drawn live, above the cached layer). */
  hotIds(now = Date.now(), ms = HOT_MS): Set<string> {
    const out = new Set<string>();
    for (const [id, t] of this.hot) {
      if (now - t <= ms) out.add(id);
      else this.hot.delete(id);
    }
    return out;
  }

  replace(doc: Doc) {
    this.structVersion++;
    this.hot.clear();
    this.doc = doc;
    this.ready = true;
    this.emit();
  }

  /**
   * Feed one received data packet. Returns what the caller must act on:
   * `req` (someone asked for a snapshot), `end` (board closed), or null.
   */
  async receive(bytes: Uint8Array): Promise<Packet | null> {
    let p = decodePacket(bytes);
    if (!p) return null;
    if (p.t === 'chunk') {
      p = this.chunks.add(p);
      if (!p) return null;
    }
    if (p.t === 'ops' && Array.isArray(p.ops)) {
      this.apply(p.ops);
      // The author's text arrived for real: drop their live preview.
      if (p.by && p.ops.some((o) => o.k === 'add' && o.item?.k === 'text')) this.setTyping(p.by, null);
      return null;
    }
    if (p.t === 'typing') {
      if (typeof p.by === 'string' && p.by) this.setTyping(p.by, typingFromPacket(p));
      return null;
    }
    if (p.t === 'laser') {
      if (Array.isArray(p.pts)) this.addLaser(p.pts.slice(0, 200));
      return null;
    }
    if (p.t === 'snap') {
      const doc = await decodeSnapshot(p);
      if (doc) this.replace(doc);
      return null;
    }
    return p;
  }

  async snapshotPackets(): Promise<Uint8Array[]> {
    return encodePacket(await encodeSnapshot(this.doc));
  }
}

/** Live text-box contents (`text: null` when the box closes). */
export function typingPacket(by: string, t: { p: string; x: number; y: number; c: string; size: number; text: string } | null): Uint8Array {
  const body = t
    ? { v: 1, t: 'typing', by, p: t.p, x: Math.round(t.x), y: Math.round(t.y), c: t.c, size: Math.round(t.size), text: t.text.slice(0, 2000) }
    : { v: 1, t: 'typing', by, text: null };
  return new TextEncoder().encode(JSON.stringify(body));
}

export function laserPacket(pts: number[]): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ v: 1, t: 'laser', pts: pts.map((n) => Math.round(n)) }));
}

export function opsPackets(ops: Op[]): Uint8Array[] {
  return encodePacket({ v: 1, t: 'ops', ops });
}

/** Packets ↔ base64 (the server keeps the latest snapshot in Redis: /whiteboard `snap` / `stored`). */
export function packetsToB64(packets: Uint8Array[]): string[] {
  return packets.map((p) => {
    let bin = '';
    for (let i = 0; i < p.length; i += 0x8000) bin += String.fromCharCode(...p.subarray(i, i + 0x8000));
    return btoa(bin);
  });
}

export function b64ToPackets(list: unknown): Uint8Array[] {
  if (!Array.isArray(list)) return [];
  const out: Uint8Array[] = [];
  for (const s of list) {
    if (typeof s !== 'string') continue;
    try {
      const bin = atob(s);
      const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      out.push(u);
    } catch {
      /* skip */
    }
  }
  return out;
}

/** Debounce for storing the teacher's snapshot on the server while the board changes. */
export const SNAP_STORE_MS = 5000;
