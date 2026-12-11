'use client';

/** Chat data (polling + LiveKit push), split from the chat UI so the UI can load lazily. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRoomContext } from '@livekit/components-react';
import { RoomEvent, DataPacket_Kind } from 'livekit-client';
import { replyTargetFor, resolveChatRecipient } from '@/lib/chatReply';
import { getClassroomRole, roomApiUrl, roomFetch } from '@/lib/classroomClient';
import { chatPollMs, jitterMs } from '@/lib/pollPolicy';
import { CHAT_TOPIC, chatPacketTrusted } from '@/lib/realtimePackets';
import { canPublishRoomData } from '@/lib/dataPublish';
import { usePageHidden, usePushLive } from '@/hooks/usePollSignals';

export { replyTargetFor, resolveChatRecipient };

export type ChatMessage = {
  id: string;
  roomId: string;
  senderParticipantId: string;
  senderName: string;
  senderRole: string;
  body: string;
  scope: 'TEACHER' | 'BROADCAST' | 'DIRECT' | string;
  recipientParticipantId: string | null;
  recipientName: string | null;
  createdAt: string;
};

export type StudentOpt = { id: string; displayName: string; sid?: string | null; gradeDivision?: string | null };

export type ThreadProps = {
  code: string;
  isTeacher: boolean;
  myParticipantId: string | null;
  onUnreadChange?: (n: number) => void;
  /** True while a chat surface (dock panel or share HUD) is open. */
  active?: boolean;
  /** When true, stop polling (class ended) */
  stopped?: boolean;
};

export type ChatThread = {
  messages: ChatMessage[];
  ended: boolean;
  sending: boolean;
  error: string;
  send: (text: string, destination: string) => Promise<boolean>;
  /** Upload a file and send it as a chat message (Dec 1, lib/chatFiles). */
  sendFile: (file: File, destination: string) => Promise<boolean>;
  /** Download (or inline picture) URL of a chat file. */
  fileUrl: (id: string, inline?: boolean) => string;
  /**
   * Dec 6 (#124): where to open the chat. `seq` grows each time a chat
   * surface opens; `firstUnreadId` = the oldest message not read before
   * this open (null: nothing unread, open at the latest).
   */
  openMark: { seq: number; firstUnreadId: string | null };
};

const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;

type ChatPacket = { v: 1; type: 'message'; message: ChatMessage };

/**
 * One chat subscription for the whole class. Call this from RoomInner so the
 * unread count keeps running after the floating panel unmounts its children.
 */
export function useChatThread({
  code,
  isTeacher,
  myParticipantId,
  onUnreadChange,
  active = true,
  stopped = false,
}: ThreadProps): ChatThread {
  const room = useRoomContext();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [ended, setEnded] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  /** Server-sent events are delivering messages, so the poll can back off. */
  const [sseLive, setSseLive] = useState(false);
  const lastSeenId = useRef<string | null>(null);
  const baselineDone = useRef(false);
  const sendingRef = useRef(false);
  /** Messages created before this client joined are history, not unread. */
  const joinedAt = useRef(Date.now());

  /** Newest createdAt seen: later polls ask only for what is newer. */
  const newestAt = useRef<string | null>(null);
  const mergeMessages = useCallback((incoming: ChatMessage[]) => {
    for (const m of incoming) {
      if (!newestAt.current || m.createdAt > newestAt.current) newestAt.current = m.createdAt;
    }
    setMessages((prev) => {
      const map = new Map<string, ChatMessage>();
      for (const m of prev) map.set(m.id, m);
      for (const m of incoming) map.set(m.id, m);
      const sorted = Array.from(map.values()).sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      // Bounded like the server's history (500).
      return sorted.length > 500 ? sorted.slice(-500) : sorted;
    });
  }, []);

  const fetchMessages = useCallback(async () => {
    if (stopped || ended) return;
    try {
      const since = newestAt.current;
      const res = await roomFetch(code, since ? `/messages?since=${encodeURIComponent(since)}` : '/messages');
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 410 || res.status === 401 || data.ended) {
          setEnded(true);
          setHydrated(true);
          return;
        }
        return;
      }
      if (data.ended) {
        setEnded(true);
        setHydrated(true);
        return;
      }
      if (Array.isArray(data.messages)) {
        mergeMessages(data.messages);
        setHydrated(true);
      }
    } catch {
      /* ignore poll errors */
    }
  }, [code, mergeMessages, stopped, ended]);

  useEffect(() => {
    if (stopped) {
      setEnded(true);
      return;
    }
    fetchMessages();
  }, [fetchMessages, stopped]);

  // Messages arrive as LiveKit data packets while connected; the poll repairs gaps.
  // EventSource is only a fallback when LiveKit is down (2,500 SSE + Redis
  // subscriber sockets would pin the web workers).
  const hidden = usePageHidden();
  const pushLive = usePushLive(room);
  useEffect(() => {
    if (stopped || ended || typeof EventSource === 'undefined') return;
    if (pushLive) {
      setSseLive(false);
      return;
    }
    let closed = false;
    const q = getClassroomRole(code) === 'student' ? '?as=student' : '';
    const es = new EventSource(`/api/rooms/${code.toUpperCase()}/messages/stream${q}`, { withCredentials: true });
    const onMsg = (ev: Event) => {
      const data = (ev as MessageEvent).data;
      if (typeof data !== 'string') return;
      try {
        const msg = JSON.parse(data) as { type?: string; message?: ChatMessage };
        if (msg?.type === 'message' && msg.message?.id) mergeMessages([msg.message]);
      } catch {
        /* ignore malformed event */
      }
    };
    es.addEventListener('message', onMsg);
    es.onopen = () => {
      if (!closed) setSseLive(true);
    };
    es.onerror = () => {
      if (closed) return;
      setSseLive(false);
      es.close();
    };
    return () => {
      closed = true;
      setSseLive(false);
      es.close();
    };
  }, [code, stopped, ended, mergeMessages, pushLive]);
  useEffect(() => {
    if (stopped) return;
    const t = setInterval(fetchMessages, jitterMs(chatPollMs({ hidden, pushLive: sseLive || pushLive })));
    return () => clearInterval(t);
  }, [fetchMessages, stopped, hidden, pushLive, sseLive]);

  // Reconnected after a drop: packets sent meanwhile were missed, fetch now.
  const wasLive = useRef(pushLive);
  useEffect(() => {
    if (pushLive && !wasLive.current && !stopped) void fetchMessages();
    wasLive.current = pushLive;
  }, [pushLive, fetchMessages, stopped]);

  // Baseline only after the first fetch. History from before this client
  // joined stays read; anything newer counts while every chat surface is closed.
  const [openMark, setOpenMark] = useState<{ seq: number; firstUnreadId: string | null }>({ seq: 0, firstUnreadId: null });
  const wasActive = useRef(false);
  useEffect(() => {
    if (!onUnreadChange) return;
    if (!hydrated) return;
    if (active) {
      if (!wasActive.current) {
        // Opening: the first message after the last one read is where to start.
        wasActive.current = true;
        let firstUnread: string | null = null;
        if (baselineDone.current) {
          const idx = lastSeenId.current ? messages.findIndex((m) => m.id === lastSeenId.current) : -1;
          const cand = lastSeenId.current && idx < 0 ? null : messages[idx + 1];
          firstUnread = cand && cand.senderParticipantId !== myParticipantId ? cand.id : null;
        }
        setOpenMark((cur) => ({ seq: cur.seq + 1, firstUnreadId: firstUnread }));
      }
      lastSeenId.current = messages[messages.length - 1]?.id ?? null;
      baselineDone.current = true;
      onUnreadChange(0);
      return;
    }
    wasActive.current = false;
    if (!baselineDone.current) {
      let lastPrior: string | null = null;
      for (const m of messages) {
        const t = new Date(m.createdAt).getTime();
        if (Number.isFinite(t) && t <= joinedAt.current) lastPrior = m.id;
      }
      lastSeenId.current = lastPrior;
      baselineDone.current = true;
    }
    if (!lastSeenId.current) {
      onUnreadChange(messages.length);
      return;
    }
    const idx = messages.findIndex((m) => m.id === lastSeenId.current);
    const unread = idx < 0 ? messages.length : messages.length - idx - 1;
    onUnreadChange(Math.max(0, unread));
  }, [messages, active, hydrated, onUnreadChange, myParticipantId]);

  useEffect(() => {
    if (!room) return;
    const onData = (
      payload: Uint8Array,
      participant?: { identity?: string },
      _kind?: DataPacket_Kind,
      topic?: string
    ) => {
      if (topic !== CHAT_TOPIC) return;
      if (!decoder) return;
      try {
        const msg = JSON.parse(decoder.decode(payload)) as ChatPacket;
        if (!msg || msg.v !== 1 || msg.type !== 'message' || !msg.message?.id) return;
        const m = msg.message;
        if (
          !chatPacketTrusted({
            senderIdentity: participant?.identity,
            message: m,
            identityParticipantId: m.senderParticipantId === myParticipantId ? myParticipantId : null,
          })
        ) {
          return;
        }
        if (!isTeacher) {
          if (m.scope === 'BROADCAST') {
            /* ok */
          } else if (m.scope === 'TEACHER' && m.senderParticipantId === myParticipantId) {
            /* own */
          } else if (m.scope === 'DIRECT' && (m.recipientParticipantId === myParticipantId || m.senderParticipantId === myParticipantId)) {
            /* DM to me */
          } else {
            return;
          }
        }
        mergeMessages([m]);
      } catch {
        /* ignore */
      }
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room, isTeacher, myParticipantId, mergeMessages]);

  const send = useCallback(
    async (raw: string, destination: string) => {
      const trimmed = raw.trim();
      if (!trimmed || sendingRef.current || ended) return false;
      sendingRef.current = true;
      setSending(true);
      setError('');
      try {
        const res = await roomFetch(code, '/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: trimmed, to: destination }),
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 410) {
            setEnded(true);
            setError('Class has ended');
            return false;
          }
          setError(data.error || 'Send failed');
          return false;
        }
        if (data.message) {
          mergeMessages([data.message]);
          // SFU fan-out so the web process is not on the hot path. Recipients
          // merge by id with the server backup sendData.
          try {
            // Teacher only (students hold no data grant; the server pushes theirs).
            if (canPublishRoomData(room)) {
              const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, type: 'message', message: data.message }));
              void room.localParticipant.publishData(bytes as Uint8Array<ArrayBuffer>, { reliable: true, topic: CHAT_TOPIC });
            }
          } catch {
            /* server sendData / poll still deliver */
          }
        }
        return true;
      } catch {
        setError('Network error');
        return false;
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
    },
    [code, ended, mergeMessages, room]
  );

  const [uploading, setUploading] = useState(false);
  const sendFile = useCallback(
    async (file: File, destination: string) => {
      if (ended || uploading) return false;
      if (file.size > 20 * 1024 * 1024) {
        setError('The file is larger than 20 MB');
        return false;
      }
      setUploading(true);
      setError('');
      try {
        const res = await roomFetch(code, `/chat-file?name=${encodeURIComponent(file.name)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: file,
        });
        const data = (await res.json().catch(() => ({}))) as { id?: string; name?: string; error?: string };
        if (!res.ok || !data.id) {
          setError(data.error || 'Could not send the file');
          return false;
        }
        return await send(`[file:${data.id}] ${data.name || file.name}`, destination);
      } catch {
        setError('Network error');
        return false;
      } finally {
        setUploading(false);
      }
    },
    [code, ended, uploading, send]
  );
  const fileUrl = useCallback(
    (id: string, inline = false) => roomApiUrl(code, `/chat-file/${id}${inline ? '?inline=1' : ''}`),
    [code]
  );
  return { messages, ended, sending: sending || uploading, error, send, sendFile, fileUrl, openMark };
}

