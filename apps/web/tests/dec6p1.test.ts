import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isAtBottom, onNewMessages, recipientOrder } from '../src/lib/chatView';

const st = (id: string, displayName: string, sid?: string) => ({ id, displayName, sid });
const msg = (id: string, scope: string, from: string, to: string | null, at: string) => ({ id, scope, senderParticipantId: from, recipientParticipantId: to, createdAt: at });

test('#124: recipients = raised hands (earliest first), then recent private chats, then by name', () => {
  const people = [st('a', 'Student 10'), st('b', 'Student 2'), st('c', 'Zara'), st('d', 'Amit'), st('e', 'Bela')];
  const out = recipientOrder(people, {
    hands: [{ id: 'c' }, { id: 'a' }],
    messages: [msg('m1', 'DIRECT', 't', 'd', '2026-12-06T10:00:00Z'), msg('m2', 'TEACHER', 'e', null, '2026-12-06T10:05:00Z'), msg('m3', 'BROADCAST', 't', null, '2026-12-06T10:06:00Z')],
  });
  assert.deepEqual(out.map((p) => p.id), ['c', 'a', 'e', 'd', 'b']);
});

test('#124: recipient search by name or student ID', () => {
  const people = [st('a', 'Aarav Shah', 'GOS000101'), st('b', 'Diya', 'GOS000202')];
  assert.deepEqual(recipientOrder(people, { query: 'aarav' }).map((p) => p.id), ['a']);
  assert.deepEqual(recipientOrder(people, { query: '000202' }).map((p) => p.id), ['b']);
});

test('#124: new messages follow only at the bottom or when you sent them', () => {
  assert.equal(isAtBottom({ scrollHeight: 1000, scrollTop: 690, clientHeight: 300 }), true);
  assert.equal(isAtBottom({ scrollHeight: 1000, scrollTop: 400, clientHeight: 300 }), false);
  assert.equal(onNewMessages({ wasAtBottom: false, lastIsMine: false }), 'keep');
  assert.equal(onNewMessages({ wasAtBottom: true, lastIsMine: false }), 'bottom');
  assert.equal(onNewMessages({ wasAtBottom: false, lastIsMine: true }), 'bottom');
});

test('#124: no top search bar; To on one line; opens at the first unread', () => {
  const chat = readFileSync('src/components/classroom/Chat.tsx', 'utf8');
  assert.doesNotMatch(chat, /Search students \(name \/ SID\) or messages/);
  assert.match(chat, /<RecipientPicker/);
  assert.match(chat, /chat-unread-divider/);
  assert.match(readFileSync('src/components/classroom/chatThread.ts', 'utf8'), /firstUnreadId/);
});

test('#122: student mic options render in the top layer; #125: chat and roster free over the whiteboard', () => {
  const mo = readFileSync('src/components/classroom/MicOptions.tsx', 'utf8');
  assert.match(mo, /createPortal\(/);
  assert.match(mo, /fixed z-\[1000\]/);
  const room = readFileSync('src/components/classroom/ClassroomRoom.tsx', 'utf8');
  assert.doesNotMatch(room, /wbFloatInsets/);
});
