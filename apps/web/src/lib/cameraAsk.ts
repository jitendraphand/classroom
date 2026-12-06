/**
 * Teacher asks a student to turn their camera on (Dec 6, #116), from the
 * camera sign on the student's video tile. Like the unmute request (#105):
 * the camera is never switched on remotely; the student sees Turn on /
 * Not now for ASK_MS and the teacher sees the answer.
 *
 * Packets (SIGNAL_TOPIC, server-originated only):
 *  - to the student: { v:1, type:'camera-ask', participantId, until }
 *  - to the teacher: { v:1, type:'camera-answer', participantId, answer }
 */
import { ASK_MS } from './unmuteAsk';

export { ASK_MS };

export type CameraAnswer = 'on' | 'stayed' | 'blocked' | 'timeout';
export const CAMERA_ANSWERS: readonly CameraAnswer[] = ['on', 'stayed', 'blocked', 'timeout'];

export type CameraAskPacket = { v: 1; type: 'camera-ask'; participantId: string; until: number };
export type CameraAnswerPacket = { v: 1; type: 'camera-answer'; participantId: string; answer: CameraAnswer };

export function decodeCameraPacket(raw: unknown): CameraAskPacket | CameraAnswerPacket | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.v !== 1 || typeof o.participantId !== 'string' || !o.participantId || o.participantId.length > 64) return null;
  if (o.type === 'camera-ask' && typeof o.until === 'number' && Number.isFinite(o.until)) {
    return { v: 1, type: 'camera-ask', participantId: o.participantId, until: o.until };
  }
  if (o.type === 'camera-answer' && typeof o.answer === 'string' && (CAMERA_ANSWERS as readonly string[]).includes(o.answer)) {
    return { v: 1, type: 'camera-answer', participantId: o.participantId, answer: o.answer as CameraAnswer };
  }
  return null;
}

export function cameraAnswerNote(name: string, answer: CameraAnswer): string {
  switch (answer) {
    case 'on':
      return `${name} turned their camera on.`;
    case 'stayed':
      return `${name} chose to keep their camera off.`;
    case 'blocked':
      return `${name} could not turn the camera on: it is blocked in their browser.`;
    case 'timeout':
      return `${name} did not answer; their camera stays off.`;
  }
}

export const CAMERA_ASK_TITLE = 'Your teacher is asking you to turn on your camera';
export const cameraAskKey = (code: string, participantId: string) => `cameraask:${code}:${participantId}`;
