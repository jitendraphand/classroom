import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { followHeadset, isHeadsetLabel } from '../src/lib/audio/audioDevices';
import { freshLevel, levelStep, MIN_GAIN, LEVEL_TARGET } from '../src/lib/audio/levelling';
import { describeMicHealth, readSenderStats } from '../src/lib/audio/micHealth';
import { micAudioPreset, TEACHER_VOICE_BPS } from '../src/lib/audio/audioQuality';

const builtIn = { id: 'b', label: 'MacBook Pro Microphone' };
const headset = { id: 'h', label: 'Jabra Evolve2 Headset' };
const usb = { id: 'u', label: 'USB Audio Device' };

test('#109 B: teacher voice at 48 kbps, students speech, both high priority', () => {
  assert.equal(TEACHER_VOICE_BPS, 48_000);
  assert.deepEqual(micAudioPreset(true), { maxBitrate: 48_000, priority: 'high' });
  const st = micAudioPreset(false);
  assert.ok(st.maxBitrate < 48_000);
  assert.equal(st.priority, 'high');
  const pub = readFileSync('src/components/classroom/SelectivePublisher.tsx', 'utf8');
  assert.match(pub, /audioPreset: micAudioPreset\(isTeacher\)/);
  assert.match(pub, /red: isTeacher/);
});

test('#109 B: loud students are turned down, never below the floor, quiet ones untouched', () => {
  let s = freshLevel();
  for (let i = 0; i < 40; i++) s = levelStep(s, 0.9, true);
  assert.ok(s.gain < 0.6 && s.gain >= MIN_GAIN, String(s.gain));
  let q = freshLevel();
  for (let i = 0; i < 40; i++) q = levelStep(q, LEVEL_TARGET / 2, true);
  assert.equal(q.gain, 1);
  // Silence does not move anything.
  assert.deepEqual(levelStep(s, 0, false), s);
});

test('#109 C: a plugged-in headset is followed unless the user pinned a device', () => {
  assert.ok(isHeadsetLabel(headset.label));
  assert.ok(isHeadsetLabel('AirPods Pro'));
  assert.ok(!isHeadsetLabel(builtIn.label));
  assert.equal(followHeadset([builtIn], [builtIn, headset], null), 'h');
  assert.equal(followHeadset([builtIn], [builtIn, usb], null), null); // not a headset
  assert.equal(followHeadset([builtIn], [builtIn, headset], { id: 'b', pinned: true }), null);
  // Unplugged: back to the default.
  assert.equal(followHeadset([builtIn, headset], [builtIn], { id: 'h', pinned: false }), '');
  // A pinned device that vanished also falls back.
  assert.equal(followHeadset([builtIn, usb], [builtIn], { id: 'u', pinned: true }), '');
});

test('#109 C: the mic choice republishes through the voice chain, with a soft constraint', () => {
  const vp = readFileSync('src/lib/audio/voiceProcessor.ts', 'utf8');
  assert.match(vp, /#\$\{micDeviceKey\(\)\}/);
  assert.match(vp, /ideal: micDeviceKey\(\)/);
  assert.match(readFileSync('src/components/classroom/AudioRouting.tsx', 'utf8'), /switchActiveDevice\('audiooutput'/);
});

test('#109 A: iPhone audio session follows the mic; D: unmute is measured until packets leave', () => {
  const pub = readFileSync('src/components/classroom/SelectivePublisher.tsx', 'utf8');
  assert.ok(pub.indexOf('audioSessionForMic(true)') < pub.indexOf('createVoiceTrack(isTeacher)'));
  assert.match(pub, /audioSessionForMic\(false\)/);
  assert.match(pub, /watchMicSend\(mine/);
  const st = readSenderStats([
    { type: 'outbound-rtp', kind: 'audio', packetsSent: 12 },
    { type: 'outbound-rtp', kind: 'video', packetsSent: 900 },
    { type: 'remote-inbound-rtp', kind: 'audio', fractionLost: 0.012, jitter: 0.008, roundTripTime: 0.12 },
  ]);
  assert.deepEqual(st, { packetsSent: 12, lossPct: 1.2, jitterMs: 8, rttMs: 120 });
  assert.match(describeMicHealth({ state: 'live', unmuteMs: 140, lossPct: 1.2, jitterMs: 8, rttMs: 120 })!, /^Sending well: unmute 140 ms/);
  assert.match(describeMicHealth({ state: 'live', unmuteMs: 140, lossPct: 9, jitterMs: 8, rttMs: 120 })!, /^Weak connection/);
  assert.equal(describeMicHealth({ state: 'connecting', unmuteMs: null, lossPct: null, jitterMs: null, rttMs: null }), 'Connecting your microphone…');
});

test('#109 privacy: nothing here turns a student mic on or bypasses the teacher grant', () => {
  for (const f of ['src/components/classroom/AudioRouting.tsx', 'src/lib/audio/audioDevices.ts', 'src/lib/audio/micHealth.ts']) {
    const src = readFileSync(f, 'utf8');
    assert.doesNotMatch(src, /setMicrophoneEnabled|publishTrack|unmute\(/, f);
  }
});
