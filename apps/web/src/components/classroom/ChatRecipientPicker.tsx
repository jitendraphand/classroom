'use client';

/**
 * Teacher chat "To:" picker (Dec 6, #124): one line, "To: [Everyone ▾]".
 * Opening it lists Everyone first, then a search box (name / student ID),
 * then the students: raised hands first, then recent private chats, then by
 * name (lib/chatView recipientOrder). Touch and keyboard (type, ↑ ↓, Enter, Esc).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { recipientOrder } from '@/lib/chatView';
import { IconHand } from '@/components/ui/Icons';
import type { ChatMessage, StudentOpt } from './chatThread';

export function RecipientPicker({
  to,
  onChange,
  students,
  hands,
  messages,
}: {
  to: 'all' | string;
  onChange: (to: 'all' | string) => void;
  students: StudentOpt[];
  hands: readonly { id: string }[];
  messages: readonly ChatMessage[];
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement | null>(null);
  const search = useRef<HTMLInputElement | null>(null);
  const handSet = useMemo(() => new Set(hands.map((h) => h.id)), [hands]);
  const list = useMemo(() => recipientOrder(students, { hands, messages, query }), [students, hands, messages, query]);
  // Row 0 = Everyone, rows 1.. = students.
  const rows: Array<'all' | StudentOpt> = useMemo(() => ['all', ...list], [list]);
  const current = to === 'all' ? null : students.find((s) => s.id === to) ?? null;

  useEffect(() => {
    if (!open) return;
    setActive(0);
    window.setTimeout(() => search.current?.focus(), 0);
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);
  useEffect(() => setActive((a) => Math.min(a, rows.length - 1)), [rows.length]);

  const pick = (row: 'all' | StudentOpt) => {
    onChange(row === 'all' ? 'all' : row.id);
    setOpen(false);
    setQuery('');
  };

  return (
    <div ref={box} className="relative" data-no-drag>
      <div className="flex items-center gap-2 text-2xs font-medium text-slate-400">
        <span>To:</span>
        <button
          type="button"
          className={cn('chat-to-btn', current && 'is-direct')}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label="Send to"
          data-testid="chat-to"
          onClick={() => setOpen((v) => !v)}
        >
          <span className="min-w-0 flex-1 truncate text-left">
            {current ? (current.gradeDivision ? `${current.displayName} · ${current.gradeDivision}` : current.displayName) : 'Everyone'}
          </span>
          <svg viewBox="0 0 12 12" width={10} height={10} aria-hidden>
            <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {current && (
          <button type="button" className="shrink-0 text-2xs font-semibold text-sky-300 hover:underline" onClick={() => onChange('all')} title="Send the next message to everyone">
            Everyone
          </button>
        )}
      </div>
      {open && (
        <div className="chat-to-pop" role="listbox" aria-label="Send to" data-testid="chat-to-list">
          <button
            type="button"
            role="option"
            aria-selected={to === 'all'}
            className={cn('chat-to-row font-semibold', active === 0 && 'is-active', to === 'all' && 'is-chosen')}
            onMouseEnter={() => setActive(0)}
            onClick={() => pick('all')}
          >
            Everyone
          </button>
          <input
            ref={search}
            type="search"
            className="chat-to-search"
            placeholder="Search students (name / SID)…"
            aria-label="Search students"
            data-testid="chat-to-search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(1);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(rows.length - 1, a + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const row = rows[active];
                if (row) pick(row);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setOpen(false);
              }
            }}
          />
          <div className="chat-to-scroll">
            {list.length === 0 && <p className="px-2 py-1.5 text-2xs text-slate-400">No student matches</p>}
            {list.map((st, i) => (
              <button
                key={st.id}
                type="button"
                role="option"
                aria-selected={to === st.id}
                className={cn('chat-to-row', active === i + 1 && 'is-active', to === st.id && 'is-chosen')}
                onMouseEnter={() => setActive(i + 1)}
                onClick={() => pick(st)}
              >
                {handSet.has(st.id) && <IconHand size={11} className="shrink-0 text-amber-300" aria-label="Hand raised" />}
                <span className="min-w-0 flex-1 truncate">{st.displayName}</span>
                {st.gradeDivision && <span className="shrink-0 text-slate-500">{st.gradeDivision}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
