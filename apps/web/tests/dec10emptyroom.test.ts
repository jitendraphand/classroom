import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { emptyRoomLabel, emptyRoomView } from '../src/lib/liveClassesLogic';
import type { TeacherStatusView } from '../src/lib/teacherLinkLogic';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const away = (ageMs: number | null): TeacherStatusView => ({ status: 'away', since: ageMs == null ? null : 1_000, ageMs });

test('Part 4: empty only when the SFU counts no students and the teacher is away', () => {
  assert.deepEqual(emptyRoomView({ countSource: 'livekit', studentCount: 0, teacher: away(90_000) }), { since: 1_000, ageMs: 90_000 });
  // Students still there: not empty.
  assert.equal(emptyRoomView({ countSource: 'livekit', studentCount: 3, teacher: away(90_000) }), null);
  // Teacher reconnecting / connected / unknown: not empty.
  for (const status of ['reconnecting', 'connected', 'background', 'unknown'] as const) {
    assert.equal(emptyRoomView({ countSource: 'livekit', studentCount: 0, teacher: { status, since: null, ageMs: null } }), null, status);
  }
  // The attendance fallback count can lag: never mark empty from it.
  assert.equal(emptyRoomView({ countSource: 'attendance', studentCount: 0, teacher: away(90_000) }), null);
  assert.equal(emptyRoomView({ countSource: 'livekit', studentCount: 0 }), null);
});

test('Part 4: label says how long', () => {
  assert.equal(emptyRoomLabel({ since: null, ageMs: null }), 'Room empty — teacher dropped');
  assert.equal(emptyRoomLabel({ since: 1, ageMs: 30_000 }), 'Room empty — teacher dropped · under 1 min');
  assert.equal(emptyRoomLabel({ since: 1, ageMs: 12 * 60_000 + 5_000 }), 'Room empty — teacher dropped · 12 min');
});

test('Part 4: the card offers End; nothing ends a class on its own', () => {
  const card = read('src/components/admin/OngoingClasses.tsx');
  assert.match(card, /data-testid="live-card-empty"/);
  assert.match(card, /data-testid="live-card-empty-end"[\s\S]*?onAskEnd\(\)/);
  assert.match(card, /data-testid="live-empty-count"/);
  // The webhook's room_finished only records the teacher absent; it never ends the class.
  const presence = read('src/lib/teacherPresenceLogic.ts');
  const finished = presence.slice(presence.indexOf("action.kind === 'room-finished'"));
  assert.doesNotMatch(finished.slice(0, 300), /endClass|status: 'ENDED'/);
});
