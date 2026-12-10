'use client';
/**
 * Whiteboard wiring for the web app (the board UI + model are shared with the
 * Windows teacher app in lib/whiteboard).
 *
 * - WhiteboardHost: web teacher. Owns the board; publishes ops over LiveKit
 *   data (topic `wb`, reliable); answers snapshot requests relayed by the
 *   server and sends a snapshot to every participant that connects. Also
 *   applies student annotation ops that arrive on `wb` (identity-stamped).
 * - WhiteboardViewer: students (and admin preview/observer). Renders the
 *   teacher's board scaled to the viewport; asks for a snapshot on start and
 *   after every reconnect; students allowed to draw publish ops on `wb`
 *   (HTTP `/whiteboard` ops remains a fallback).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRoomContext } from '@livekit/components-react';
import { ConnectionState, RoomEvent, type RemoteParticipant } from 'livekit-client';
import { MEETING_BAR_PX } from '@/lib/shareChrome';
import { WhiteboardBoard } from '@/lib/whiteboard/WhiteboardBoard';
import { setAssetUrlResolver } from '@/lib/whiteboard/render';
import { WhiteboardSession, b64ToPackets, laserPacket, opsPackets, packetsToB64, typingPacket } from '@/lib/whiteboard/session';
import { createWbSnapStore } from '@/lib/wbSnapStore';
import { WB_TOPIC, cleanDoc, encodePacket, isOwnRelayEcho, studentOpAllowed, type Op, type Packet } from '@/lib/whiteboard/model';
import { canPublishRoomData } from '@/lib/dataPublish';
import { roomApiUrl, roomFetch } from '@/lib/classroomClient';

/** Board pictures (`asset:<id>`) of this class, fetched over HTTP by every viewer. */
export function useAssetUrls(assetUrl: ((id: string) => string) | undefined) {
  useEffect(() => {
    if (!assetUrl) return;
    setAssetUrlResolver(assetUrl);
    return () => setAssetUrlResolver(null);
  }, [assetUrl]);
}

export const wbStoreKey = (code: string) => `wb_doc_${code.toUpperCase()}`;
/** Which class (ClassSession id) the saved board belongs to (Dec 3). */
export const wbOwnerKey = (code: string) => `wb_owner_${code.toUpperCase()}`;
/**
 * A paused (or reload-saved) board belongs to one class only: drop it when the
 * same class code is reopened as a new class.
 */
export function forgetBoardOfOtherClass(code: string, classSessionId: string | null | undefined) {
  if (!classSessionId) return;
  try {
    const owner = sessionStorage.getItem(wbOwnerKey(code));
    if (owner && owner !== classSessionId) {
      sessionStorage.removeItem(wbStoreKey(code));
      sessionStorage.removeItem(wbOwnerKey(code));
    }
    if (!owner && sessionStorage.getItem(wbStoreKey(code))) sessionStorage.removeItem(wbStoreKey(code));
  } catch {
    /* ignore */
  }
}
/** Stop: forget the board (Pause keeps it for this class). */
export function clearSavedBoard(code: string) {
  try {
    sessionStorage.removeItem(wbStoreKey(code));
    sessionStorage.removeItem(wbOwnerKey(code));
  } catch {
    /* ignore */
  }
}
/** A board saved by this tab (reload / rejoin while the whiteboard was open). */
export function hasSavedBoard(code: string): boolean {
  try {
    return !!sessionStorage.getItem(wbStoreKey(code));
  } catch {
    return false;
  }
}

const isTeacherId = (id: string) => id.startsWith('teacher_') && !id.endsWith('__screen');

/** Ops relayed by the server for a student carry `by`; keep only what that student may do. */
export function filterRelayed(session: WhiteboardSession, p: Packet & { by?: string }): boolean {
  if (p.t !== 'ops' || !p.by) return true;
  p.ops = p.ops.filter((op) => studentOpAllowed(op, p.by!, session.doc));
  return p.ops.length > 0;
}

export function WhiteboardHost({
  code,
  identity,
  classSessionId,
  onClose,
  stopRef,
}: {
  code: string;
  identity: string;
  /** Class the board belongs to; a paused board is kept for this class only. */
  classSessionId?: string | null;
  onClose: () => void;
  stopRef?: { current: (() => void) | null };
}) {
  const room = useRoomContext();
  useAssetUrls(useCallback((id: string) => roomApiUrl(code, `/whiteboard/asset/${id}`), [code]));
  // Pictures and PDF pages: uploaded once, then referenced by id (lib/whiteboardAssets).
  const uploadImage = useCallback(
    async (blob: Blob) => {
      const res = await roomFetch(code, '/whiteboard/asset', { method: 'POST', headers: { 'Content-Type': blob.type || 'image/jpeg' }, body: blob });
      const j = res.ok ? ((await res.json().catch(() => null)) as { id?: string } | null) : null;
      return j?.id ? `asset:${j.id}` : null;
    },
    [code]
  );
  // PDF the device could not open itself (older iPads): the server renders it (Dec 3, #108).
  const pdfOnServer = useCallback(
    async (file: Blob) => {
      const res = await roomFetch(code, '/whiteboard/pdf', { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: file });
      const j = (await res.json().catch(() => null)) as { pages?: Array<{ id: string; w: number; h: number }>; total?: number; error?: string } | null;
      if (!res.ok || !j?.pages?.length) throw new Error(j?.error || `Server could not open the PDF (${res.status})`);
      return { pages: j.pages.map((p) => ({ src: `asset:${p.id}`, w: p.w, h: p.h })), total: j.total ?? j.pages.length };
    },
    [code]
  );
  // Word / PowerPoint / Excel: converted on the server (Dec 6, #123).
  const officeOnServer = useCallback(
    async (file: File) => {
      const res = await roomFetch(code, `/whiteboard/office?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
      const j = (await res.json().catch(() => null)) as { pages?: Array<{ id: string; w: number; h: number }>; total?: number; error?: string } | null;
      if (!res.ok || !j?.pages?.length) throw new Error(j?.error || `The server could not convert this file (${res.status})`);
      return { pages: j.pages.map((p) => ({ src: `asset:${p.id}`, w: p.w, h: p.h })), total: j.total ?? j.pages.length };
    },
    [code]
  );
  const session = useMemo(() => {
    // Survive a reload / rejoin of the teacher tab (the board lives here).
    try {
      const raw = sessionStorage.getItem(wbStoreKey(code));
      const doc = raw ? cleanDoc(JSON.parse(raw)) : null;
      if (doc) return new WhiteboardSession(doc, true);
    } catch {
      /* ignore */
    }
    return new WhiteboardSession(undefined, true);
  }, [code]);
  const stoppedRef = useRef(false);
  const ownerRef = useRef(classSessionId);
  ownerRef.current = classSessionId;
  useEffect(() => {
    let t: number | null = null;
    const save = () => {
      try {
        sessionStorage.setItem(wbStoreKey(code), JSON.stringify(session.doc));
        if (ownerRef.current) sessionStorage.setItem(wbOwnerKey(code), ownerRef.current);
      } catch {
        /* quota (large images): keep going without persistence */
      }
    };
    const off = session.subscribe(() => {
      if (t !== null) return;
      t = window.setTimeout(() => {
        t = null;
        save();
      }, 1000);
    });
    return () => {
      off();
      if (t !== null) window.clearTimeout(t);
      // Pause / leave: keep the last second of writing too. Stop clears it.
      if (!stoppedRef.current) save();
    };
  }, [session, code]);

  /**
   * Offline board (Dec 9, Part G5). A change that cannot be sent is not
   * dropped any more: the board is marked as owed, and the whole board goes
   * out once the connection is back (it holds every queued change, in order).
   * A fresh mount owes it too: after a rejoin the first snapshots used to give
   * up before the new connection was ready, and students kept a stale board.
   */
  const resyncRef = useRef(true);
  const [offline, setOffline] = useState(false);
  const [unsent, setUnsent] = useState(false);
  const publish = useCallback(
    async (packets: Uint8Array[], to?: string[]) => {
      // Students never publish board data; only the teacher host calls this.
      const pause = () => new Promise((resolve) => setTimeout(resolve, 200));
      for (const data of packets) {
        let sent = false;
        for (let attempt = 0; attempt < 8 && !sent; attempt++) {
          // Offline: keep the change on the board; the resync sends it.
          if (room.state !== ConnectionState.Connected) break;
          try {
            await room.localParticipant.publishData(data as Uint8Array<ArrayBuffer>, {
              reliable: true,
              topic: WB_TOPIC,
              destinationIdentities: to,
            });
            sent = true;
          } catch (e) {
            // The first failure is usually mid-renegotiation. Retry quietly.
            if (attempt >= 7) console.warn('whiteboard publish', e);
            else await pause();
          }
        }
        if (!sent) {
          // A snapshot for one student: they ask again. Anything else: resync all.
          if (!to) {
            resyncRef.current = true;
            setUnsent(true);
          }
          return;
        }
      }
    },
    [room]
  );
  const sendSnapshot = useCallback(async (to?: string[]) => publish(await session.snapshotPackets(), to), [publish, session]);
  // Laser pointer: lossy and never retried (a late laser point is useless).
  const publishLaser = useCallback(
    (pts: number[]) => {
      if (room.state !== ConnectionState.Connected) return;
      void room.localParticipant.publishData(laserPacket(pts) as Uint8Array<ArrayBuffer>, { reliable: false, topic: WB_TOPIC }).catch(() => undefined);
    },
    [room]
  );

  // Live text while the teacher types (Dec 3, #101): reliable, so the final
  // "box closed" is never lost; at most ~8 a second.
  const publishTyping = useCallback(
    (t: { p: string; x: number; y: number; c: string; size: number; text: string } | null) => {
      if (room.state !== ConnectionState.Connected) return;
      void room.localParticipant
        .publishData(typingPacket(identity, t) as Uint8Array<ArrayBuffer>, { reliable: true, topic: WB_TOPIC })
        .catch(() => undefined);
    },
    [room, identity]
  );

  // Keep the latest snapshot on the server too (Redis): a student whose request the
  // teacher's device cannot answer (teacher reconnecting, other web instance /
  // media node) still gets the board. Dec 10 (Part 5, lib/wbSnapStore): one
  // save at a time, bigger boards less often, backing off after failures.
  useEffect(() => {
    const store = createWbSnapStore({
      build: async () => packetsToB64(await session.snapshotPackets()),
      send: async (packets, signal) => {
        const r = await roomFetch(code, '/whiteboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'snap', packets }),
          signal,
        });
        return r.ok;
      },
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (t) => window.clearTimeout(t as number),
    });
    const off = session.subscribe(() => store.changed());
    store.saveSoon(1500);
    return () => {
      off();
      store.dispose();
    };
  }, [session, code]);

  useEffect(() => {
    void roomFetch(code, '/whiteboard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'on' }) });
    void sendSnapshot();
    const snapSoon = window.setTimeout(() => void sendSnapshot(), 500);
    const snapLater = window.setTimeout(() => void sendSnapshot(), 1500);
    const onData = (payload: Uint8Array, participant?: RemoteParticipant, _k?: unknown, topic?: string) => {
      if (topic !== WB_TOPIC) return;
      void (async () => {
        const text = new TextDecoder().decode(payload);
        let p: (Packet & { by?: string }) | null = null;
        try {
          p = JSON.parse(text);
        } catch {
          return;
        }
        if (!p) return;
        // Host: only server-originated packets (snapshot requests, and student
        // ops the server relayed after checking their draw permission, with
        // `by` stamped by the server). Students cannot publish data.
        if (participant) return;
        if (p.t === 'req') return void sendSnapshot([p.to]);
        if (p.t === 'ops' && !filterRelayed(session, p)) return;
        await session.receive(new TextEncoder().encode(JSON.stringify(p)));
      })();
    };
    const onJoin = (p: RemoteParticipant) => void sendSnapshot([p.identity]);
    const onReconnected = () => void sendSnapshot();
    room.on(RoomEvent.DataReceived, onData);
    room.on(RoomEvent.ParticipantConnected, onJoin);
    room.on(RoomEvent.Reconnected, onReconnected);
    return () => {
      window.clearTimeout(snapSoon);
      window.clearTimeout(snapLater);
      room.off(RoomEvent.DataReceived, onData);
      room.off(RoomEvent.ParticipantConnected, onJoin);
      room.off(RoomEvent.Reconnected, onReconnected);
    };
  }, [room, code, session, sendSnapshot]);

  // Send the owed board as soon as the connection is up (also checked every
  // 2 s in case a state change was missed), and refresh the server's copy.
  useEffect(() => {
    let flushing = false;
    const flush = async () => {
      const up = room.state === ConnectionState.Connected;
      setOffline(!up);
      if (!up || !resyncRef.current || flushing) return;
      flushing = true;
      resyncRef.current = false;
      try {
        const packets = await session.snapshotPackets();
        await publish(packets);
        if (!resyncRef.current) {
          setUnsent(false);
          void roomFetch(code, '/whiteboard', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'snap', packets: packetsToB64(packets) }),
          }).catch(() => undefined);
        }
      } finally {
        flushing = false;
      }
    };
    const onState = () => void flush();
    room.on(RoomEvent.ConnectionStateChanged, onState);
    const iv = window.setInterval(onState, 2000);
    onState();
    return () => {
      room.off(RoomEvent.ConnectionStateChanged, onState);
      window.clearInterval(iv);
    };
  }, [room, session, publish, code]);

  const stop = useCallback(() => {
    stoppedRef.current = true;
    clearSavedBoard(code);
    void roomFetch(code, '/whiteboard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'off' }) });
    onClose();
  }, [code, onClose]);

  if (stopRef) stopRef.current = stop;
  // Full-height board. The meeting bar owns the right 54px (Stop, End, mic).
  // The teacher footer is hidden while this is open.
  return (
    <div className="fixed bottom-0 left-0 top-0 z-40 flex bg-[#0b0f14]" style={{ right: MEETING_BAR_PX, top: 0 }} data-testid="wb-host">
      <div className="relative min-w-0 flex-1">
        {(offline || unsent) && (
          <div
            role="status"
            aria-live="polite"
            data-testid="wb-offline"
            className="pointer-events-none absolute bottom-3 left-1/2 z-[5] max-w-[min(90%,28rem)] -translate-x-1/2 rounded-full border border-amber-300/40 bg-black/80 px-4 py-1.5 text-center text-xs font-semibold text-amber-100"
          >
            {offline ? 'You are offline. Keep writing: the board is sent to the class when you reconnect.' : 'Sending your board to the class…'}
          </div>
        )}
        <WhiteboardBoard session={session} mode="edit" identity={identity} onSend={(ops) => void publish(opsPackets(ops))} onLaser={publishLaser} onTyping={publishTyping} onClose={stop} hideStop uploadImage={uploadImage} pdfOnServer={pdfOnServer} officeOnServer={officeOnServer} />
      </div>
    </div>
  );
}

/**
 * Viewer. `requestSnapshot` asks for the board (student route or admin route).
 * `sendOps` (students allowed to draw) posts annotation ops to the relay.
 */
export function WhiteboardViewer({
  identity,
  canAnnotate,
  requestSnapshot,
  fetchStored,
  sendOps,
  disableZoom = false,
  assetUrl,
}: {
  identity: string;
  /** URL of a board picture `asset:<id>` for this viewer (stable function). */
  assetUrl?: (id: string) => string;
  canAnnotate: boolean;
  requestSnapshot: () => void;
  /** Server-kept snapshot (base64 packets) when the teacher's device does not answer. */
  fetchStored?: () => Promise<unknown>;
  sendOps?: (ops: Op[]) => Promise<unknown>;
  disableZoom?: boolean;
}) {
  const room = useRoomContext();
  useAssetUrls(assetUrl);
  const session = useMemo(() => new WhiteboardSession(), []);
  const reqRef = useRef(requestSnapshot);
  reqRef.current = requestSnapshot;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const storedRef = useRef(fetchStored);
  storedRef.current = fetchStored;

  useEffect(() => {
    const onData = (payload: Uint8Array, participant?: RemoteParticipant, _k?: unknown, topic?: string) => {
      if (topic !== WB_TOPIC) return;
      void (async () => {
        let p: (Packet & { by?: string }) | null = null;
        try {
          p = JSON.parse(new TextDecoder().decode(payload));
        } catch {
          return;
        }
        if (!p || p.t === 'req') return;
        // Viewer: the teacher's host, or the server (relayed student ops).
        if (participant && !isTeacherId(participant.identity)) return;
        if (isOwnRelayEcho(p, identityRef.current)) return; // my own stroke, already drawn locally
        if (p.t === 'ops' && !filterRelayed(session, p)) return;
        await session.receive(new TextEncoder().encode(JSON.stringify(p)));
      })();
    };
    room.on(RoomEvent.DataReceived, onData);
    const ask = () => reqRef.current();
    room.on(RoomEvent.Reconnected, ask);
    ask();
    // No snapshot yet (teacher reconnecting, lost packet): ask again a few times.
    let tries = 0;
    const iv = window.setInterval(() => {
      if (session.ready || ++tries > 6) return window.clearInterval(iv);
      ask();
      // The teacher's device did not answer: use the copy the server keeps.
      void storedRef.current?.().then(async (list) => {
        if (session.ready) return;
        for (const bytes of b64ToPackets(list)) await session.receive(bytes);
      });
    }, 5000);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
      room.off(RoomEvent.Reconnected, ask);
      window.clearInterval(iv);
    };
  }, [room, session]);

  // Students: coalesce ops, one request in flight (the 30 ms batches merge while waiting).
  const queue = useRef<Op[]>([]);
  const busy = useRef(false);
  const pump = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      while (queue.current.length) {
        const ops = queue.current.splice(0, 20);
        let published = false;
        try {
          if (canPublishRoomData(room)) {
            for (const data of encodePacket({ v: 1, t: 'ops', ops, by: identityRef.current })) {
              await room.localParticipant.publishData(data as Uint8Array<ArrayBuffer>, { reliable: true, topic: WB_TOPIC });
            }
            published = true;
          }
        } catch {
          published = false;
        }
        if (!published && sendOps) await sendOps(ops).catch(() => undefined);
      }
    } finally {
      busy.current = false;
    }
  }, [sendOps, room]);

  return (
    <WhiteboardBoard
      session={session}
      mode={canAnnotate ? 'annotate' : 'view'}
      identity={identity}
      onSend={(ops) => {
        queue.current.push(...ops);
        void pump();
      }}
      waitingLabel="Loading the whiteboard…"
      disableZoom={disableZoom}
    />
  );
}
