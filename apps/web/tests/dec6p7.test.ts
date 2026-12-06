import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rosterMicState } from '../src/lib/speakingRules';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('Dec 6: one click on a locked or muted student mic unlocks and asks', () => {
  const locked = rosterMicState({ name: 'Asha', mutedByTeacher: true, micLive: false });
  assert.equal(locked.action, 'allow');
  assert.match(locked.label, /Click to let them speak and ask them to unmute/);
  const ruleAllows = rosterMicState({ name: 'Asha', mutedByTeacher: true, micLive: false, rule: 'anyone' as never, camOn: true });
  if (ruleAllows.action === 'allow') assert.doesNotMatch(ruleAllows.label, /click again/i);
  const open = rosterMicState({ name: 'Asha', mutedByTeacher: false, micLive: false });
  assert.equal(open.action, 'ask');
  const live = rosterMicState({ name: 'Asha', mutedByTeacher: false, micLive: true });
  assert.equal(live.action, 'mute');
  const room = read('src/components/classroom/ClassroomRoom.tsx');
  assert.match(room, /if \(await muteStudent\(participantId, false\)\) await askUnmute\(participantId\)/);
  assert.match(room, /mic\.action === 'allow' \? unlockAndAsk\(st\.id\)/);
  // The student's page may still show "locked" when the request arrives: the tap is kept.
  assert.match(room, /pendingUnmuteRef\.current = Date\.now\(\)/);
  const roster = read('src/components/classroom/TeacherRoster.tsx');
  assert.match(roster, /mic\.action === 'allow' \? \(onUnlockAsk \? onUnlockAsk\(p\.id\)/);
});
