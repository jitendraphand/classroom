'use client';

import { useEffect, useRef } from 'react';
import { roomFetch } from '@/lib/classroomClient';
import { queryMediaPermission, type MediaAccessIssue } from '@/lib/permissions';
import { parseMicBlockKind, type MicBlockKind } from '@/lib/micBlocked';

/**
 * Dec 10 (Part 2): tell the teacher when this student's microphone is blocked
 * on the device, and when it works again (lib/micBlocked, POST /mic-blocked).
 *
 * - A new mic issue reports its kind.
 * - The issue going away is NOT proof (Dismiss and turning the mic off clear
 *   it too). A permission block clears only once the browser says the
 *   permission is granted; any block clears once the mic is actually live.
 */
export function useMicBlockedReport(code: string, enabled: boolean, micIssue: MediaAccessIssue | null, micLive: boolean) {
  const sent = useRef<MicBlockKind | null>(null);
  const send = useRef((kind: MicBlockKind | null) => {
    if (kind === sent.current) return;
    const prev = sent.current;
    sent.current = kind;
    void roomFetch(code, '/mic-blocked', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind }),
      keepalive: true,
    })
      .then((r) => {
        if (!r.ok && r.status !== 429) sent.current = prev;
      })
      .catch(() => {
        sent.current = prev;
      });
  });

  useEffect(() => {
    if (!enabled) return;
    if (micIssue && micIssue.media === 'microphone') {
      send.current(parseMicBlockKind(micIssue.kind) ?? 'unknown');
      return;
    }
    const last = sent.current;
    // Busy or missing devices have the permission already: wait for a live mic.
    if (!last || last === 'in-use' || last === 'not-found') return;
    let cancelled = false;
    void queryMediaPermission('microphone').then((q) => {
      if (!cancelled && q.state === 'granted') send.current(null);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, micIssue]);

  useEffect(() => {
    if (enabled && micLive && !micIssue) send.current(null);
  }, [enabled, micLive, micIssue]);

  // On joining, and whenever the browser setting changes: a student who
  // blocked the mic before class shows up before the teacher tries to unmute
  // them (Dec 9: 218 joined that way).
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let status: PermissionStatus | null = null;
    const onChange = () => {
      if (cancelled || !status) return;
      if (status.state === 'denied') send.current('denied');
      else if (status.state === 'granted' && (sent.current === 'denied' || sent.current === 'needs-gesture' || sent.current === 'unknown')) send.current(null);
    };
    void queryMediaPermission('microphone').then((q) => {
      if (cancelled) return;
      if (q.state === 'denied') send.current('denied');
      status = q.status ?? null;
      status?.addEventListener('change', onChange);
    });
    return () => {
      cancelled = true;
      status?.removeEventListener('change', onChange);
    };
  }, [enabled]);
}
