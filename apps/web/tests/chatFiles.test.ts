import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detectChatFileType, fileMessageBody, mayDownload, parseFileMessage, safeFileName } from '../src/lib/chatFiles';

const bytes = (...h: number[]) => new Uint8Array([...h, ...new Array(16).fill(0)]);

test('only PDF, pictures, Word, Excel, PowerPoint, and the content must match the name', () => {
  assert.equal(detectChatFileType(bytes(0x25, 0x50, 0x44, 0x46), 'notes.pdf'), 'application/pdf');
  assert.equal(detectChatFileType(bytes(0xff, 0xd8, 0xff), 'photo.JPG'), 'image/jpeg');
  assert.match(detectChatFileType(bytes(0x50, 0x4b, 0x03, 0x04), 'work.docx') ?? '', /wordprocessingml/);
  assert.match(detectChatFileType(bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1), 'old.ppt') ?? '', /powerpoint/);
  assert.equal(detectChatFileType(bytes(0x4d, 0x5a), 'virus.exe'), null);
  assert.equal(detectChatFileType(bytes(0x4d, 0x5a), 'virus.pdf'), null); // an .exe renamed .pdf
  assert.equal(detectChatFileType(bytes(0x3c, 0x68, 0x74), 'page.html'), null);
});

test('names and message references', () => {
  assert.equal(safeFileName('C:\\\\Users\\\\x\\\\..\\\\evil<script>.pdf'), 'evilscript.pdf');
  const body = fileMessageBody('a'.repeat(24), 'Worksheet 4.pdf');
  assert.deepEqual(parseFileMessage(body), { id: 'a'.repeat(24), name: 'Worksheet 4.pdf' });
  assert.equal(parseFileMessage('hello [file:abc] x'), null);
});

test('who may download: the class for a class message; otherwise sender, recipient, teacher', () => {
  const base = { name: 'a.pdf', mime: 'application/pdf', size: 1, by: 's1', at: 0 };
  assert.equal(mayDownload({ ...base, audience: 'all' }, { participantId: 's9', isTeacher: false }), true);
  assert.equal(mayDownload({ ...base, audience: ['s1'] }, { participantId: 's9', isTeacher: false }), false);
  assert.equal(mayDownload({ ...base, audience: ['s1'] }, { participantId: 's1', isTeacher: false }), true);
  assert.equal(mayDownload({ ...base, audience: ['t', 's2'] }, { participantId: 's2', isTeacher: false }), true);
  assert.equal(mayDownload({ ...base }, { participantId: null, isTeacher: true }), true);
  // Not sent yet: only the uploader.
  assert.equal(mayDownload({ ...base }, { participantId: 's9', isTeacher: false }), false);
});

test('wiring: upload limits, message link, deleted at class end', () => {
  const up = readFileSync('src/app/api/rooms/[code]/chat-file/route.ts', 'utf8');
  assert.match(up, /readBodyCapped\(req, CHAT_FILE_MAX_BYTES\)/);
  const msgs = readFileSync('src/app/api/rooms/[code]/messages/route.ts', 'utf8');
  assert.match(msgs, /meta\.by !== ctx\.participantId \|\| meta\.audience/);
  assert.match(readFileSync('src/lib/teacherRoom.ts', 'utf8'), /await clearChatFiles\(code\)/);
  const dl = readFileSync('src/app/api/rooms/[code]/chat-file/[id]/route.ts', 'utf8');
  assert.match(dl, /'X-Content-Type-Options': 'nosniff'/);
});
