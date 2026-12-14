/**
 * Who may switch a student's microphone on (Dec 1, the roster's mic settings
 * button next to Mute all). Pure; the routes, LiveKit permissions and the
 * classroom UI apply it.
 *
 * - `teacher` (default): only the teacher can unmute a student, camera on or
 *   off. Students cannot unmute themselves.
 * - `camera`: students may unmute themselves, without asking, while their
 *   camera is on.
 * - `anytime`: students may unmute themselves, without asking, even with the
 *   camera off.
 *
 * Every class starts on the default (the choice is stored per class session),
 * and students always join with the microphone off. The teacher's own
 * permission (`mutedByTeacher` false, "Let … speak") works under every rule.
 * In the self-unmute rules "Mute" / "Mute all" switch microphones off; the
 * student may switch theirs on again (use the `teacher` rule to stop that).
 */
export const MIC_RULES = ['teacher', 'camera', 'anytime'] as const;
export type MicRule = (typeof MIC_RULES)[number];
export const DEFAULT_MIC_RULE: MicRule = 'teacher';

export const MIC_RULE_LABEL: Record<MicRule, string> = {
  teacher: 'Only the teacher can unmute a student',
  camera: 'Students can unmute themselves while their camera is on',
  anytime: 'Students can unmute themselves, even with the camera off',
};

export function isMicRule(v: unknown): v is MicRule {
  return typeof v === 'string' && (MIC_RULES as readonly string[]).includes(v);
}

/** Stored value for this class session. */
export function encodeMicRule(sessionId: string, rule: MicRule): string {
  return `${sessionId}|${rule}`;
}

/** The rule for this session: anything else (older session, missing, junk) is the default. */
export function decodeMicRule(raw: string | null | undefined, sessionId: string): MicRule {
  if (!raw) return DEFAULT_MIC_RULE;
  const i = raw.lastIndexOf('|');
  if (i < 0 || raw.slice(0, i) !== sessionId) return DEFAULT_MIC_RULE;
  const rule = raw.slice(i + 1);
  return isMicRule(rule) ? rule : DEFAULT_MIC_RULE;
}

/** Does the rule itself let this student publish a microphone? */
export function ruleAllowsMic(rule: MicRule, camOn: boolean): boolean {
  return rule === 'anytime' || (rule === 'camera' && camOn);
}

/** The student may switch the microphone on: the teacher allowed it, or the rule does. */
export function studentMayUnmute(opts: { rule: MicRule; teacherAllowed: boolean; camOn: boolean }): boolean {
  return opts.teacherAllowed || ruleAllowsMic(opts.rule, opts.camOn);
}

/**
 * Dec 14 (live test of Dec 13: students heard the video twice): while a
 * YouTube video shows on the stage, students' own unmute rules pause, because
 * an open student mic near speakers sends the video back to the class a
 * moment late. Only the teacher's own permission ("Let … speak") works then;
 * students raise a hand. The stored rule comes back when the video closes.
 */
export function effectiveMicRule(rule: MicRule, videoShowing: boolean): MicRule {
  return videoShowing ? 'teacher' : rule;
}

/** The student's own unmute is paused only by the video (the rule would allow it). */
export function micHeldForVideo(opts: { rule: MicRule; videoShowing: boolean; teacherAllowed: boolean; camOn: boolean }): boolean {
  return opts.videoShowing && !opts.teacherAllowed && ruleAllowsMic(opts.rule, opts.camOn);
}

export const MIC_HELD_FOR_VIDEO_NOTE = 'Your teacher is playing a video. Raise your hand to speak.';
export const VIDEO_HEADPHONES_NOTE = 'A video is playing: use headphones while you talk, so the class does not hear it twice.';
