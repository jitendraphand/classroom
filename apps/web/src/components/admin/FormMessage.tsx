'use client';

/**
 * Success / error message under a form's button (Dec 6, #120), one per form.
 * Success fades after 6 s; an error stays until the next try or its ×.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';

export const SUCCESS_MS = 6000;

export type FormMsg = { tone: 'ok' | 'error'; text: string; seq: number } | null;

export function useFormMessage() {
  const [msg, setMsg] = useState<FormMsg>(null);
  const seq = useRef(0);
  const ok = useCallback((text: string) => setMsg({ tone: 'ok', text, seq: ++seq.current }), []);
  const error = useCallback((text: string) => setMsg({ tone: 'error', text, seq: ++seq.current }), []);
  const clear = useCallback(() => setMsg(null), []);
  useEffect(() => {
    if (msg?.tone !== 'ok') return;
    const t = window.setTimeout(() => setMsg((m) => (m?.seq === msg.seq ? null : m)), SUCCESS_MS);
    return () => window.clearTimeout(t);
  }, [msg]);
  return { msg, ok, error, clear };
}

export function FormMessage({ msg, onClose, testId }: { msg: FormMsg; onClose: () => void; testId?: string }) {
  if (!msg) return null;
  return (
    <p
      role={msg.tone === 'error' ? 'alert' : 'status'}
      data-testid={testId}
      data-tone={msg.tone}
      className={cn(
        'form-msg mt-2 flex items-start gap-2 rounded-xl border px-3 py-2 text-sm',
        msg.tone === 'error' ? 'border-red-400/30 bg-red-500/10 text-danger-fg' : 'border-emerald-400/20 bg-emerald-500/10 text-emerald-100'
      )}
    >
      <span className="min-w-0 flex-1 whitespace-pre-line">{msg.text}</span>
      <button type="button" className="shrink-0 px-1 text-xs opacity-70 hover:opacity-100" aria-label="Close message" onClick={onClose}>
        ×
      </button>
    </p>
  );
}
