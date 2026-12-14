/**
 * Teacher mic ducking while the share's computer sound plays (B1, live test
 * 2026-10-17). With speakers, the room mic re-captures the video's sound
 * (measured: mic −63 → −31 dBFS, corr 0.15–0.18 with the clip) and students
 * hear it twice: clean on `screen_audio` and again, delayed, on the mic. Echo
 * cancellation cannot remove it: its reference is only this app's playback.
 *
 * Sidechain gate: while computer sound is active (its level above
 * SYS_ACTIVE_DB) and it really reaches the mic, the mic is turned down to
 * DUCK_GAIN, unless the teacher is talking. Fast attack, slow release with a
 * hold, so words are not chopped and the gate does not flutter.
 *
 * Dec 14 (live test of Dec 13: the teacher's voice was quieter while sharing,
 * also with headphones):
 * - Only on real bleed: the mic's quietest level while the computer sound
 *   plays (last BLEED_WINDOW steps) must sit BLEED_MARGIN_DB above the mic's
 *   own noise floor (learnt while no computer sound plays). With headphones
 *   the mic stays at its floor, so it is never turned down.
 * - Talking is measured against that bleed level (TALK_MARGIN_DB above it),
 *   not only the fixed TALK_OVER_DB, so a soft voice over quiet bleed passes.
 * - After speech the gain stays at 1 for TALK_HOLD_MS (word endings).
 * - Turned down by ~10 dB (was 20 dB).
 */
export const SYS_ACTIVE_DB = -45;
export const TALK_OVER_DB = -24;
export const TALK_MARGIN_DB = 9;
export const BLEED_MARGIN_DB = 6;
/** 50 ms steps: 2 s of history for the bleed level, 0.5 s before a first duck. */
export const BLEED_WINDOW = 40;
export const BLEED_MIN_STEPS = 10;
export const FLOOR_DEFAULT_DB = -60;
export const FLOOR_MAX_DB = -45;
/** How fast the learnt floor may rise per step (0.2 dB/s at 50 ms steps). */
export const FLOOR_RISE_DB = 0.01;
export const DUCK_GAIN = 0.316; // −10 dB (was −20 dB until Dec 14)
export const HOLD_MS = 350;
export const TALK_HOLD_MS = 300;

export type DuckState = {
  gain: number;
  holdUntil: number;
  ducked: boolean;
  everDucked: boolean;
  /** The mic's level with no computer sound playing (dBFS). */
  floor: number;
  /** Recent mic levels while computer sound played (dBFS, newest last). */
  recent: number[];
  talkUntil: number;
};
export const DUCK_IDLE: DuckState = {
  gain: 1,
  holdUntil: 0,
  ducked: false,
  everDucked: false,
  floor: FLOOR_DEFAULT_DB,
  recent: [],
  talkUntil: 0,
};

export function rmsDb(samples: ArrayLike<number>, scale = 1): number {
  let sum = 0;
  const n = samples.length;
  if (!n) return -120;
  for (let i = 0; i < n; i++) {
    const v = samples[i]! / scale;
    sum += v * v;
  }
  const rms = Math.sqrt(sum / n);
  return rms > 0 ? Math.max(-120, 20 * Math.log10(rms)) : -120;
}

/** One control step: system-audio level, mic level (dBFS), now (ms) → next state. */
export function duckStep(prev: DuckState, sysDb: number, micDb: number, now: number): DuckState {
  const sysActive = sysDb > SYS_ACTIVE_DB;
  let floor = prev.floor;
  let recent = prev.recent;
  if (sysActive) {
    recent = recent.length >= BLEED_WINDOW ? [...recent.slice(1), micDb] : [...recent, micDb];
  } else {
    floor = Math.min(FLOOR_MAX_DB, micDb < floor ? micDb : Math.min(micDb, floor + FLOOR_RISE_DB));
    recent = [];
  }
  const bleedDb = recent.length ? Math.min(...recent) : -120;
  const realBleed = sysActive && recent.length >= BLEED_MIN_STEPS && bleedDb > floor + BLEED_MARGIN_DB;
  // Talking: clearly above what the mic hears anyway (the bleed while computer
  // sound plays, else the floor).
  const talking = micDb > Math.min(TALK_OVER_DB, (sysActive ? bleedDb : floor) + TALK_MARGIN_DB);
  const talkUntil = talking ? now + TALK_HOLD_MS : prev.talkUntil;
  const base = { floor, recent, talkUntil };
  const wantDuck = realBleed && !talking && now >= talkUntil;
  if (wantDuck) return { ...base, gain: DUCK_GAIN, holdUntil: now + HOLD_MS, ducked: true, everDucked: true };
  // Hold: no flutter between words / frames. Talking over the sound opens at once.
  if (prev.ducked && !(talking && sysActive) && now < prev.holdUntil) return { ...prev, ...base };
  return { ...base, gain: 1, holdUntil: 0, ducked: false, everDucked: prev.everDucked };
}

export const HEADPHONES_HINT =
  "Your computer's sound is reaching your microphone (speakers). Your mic is turned down while it plays; use headphones to talk over videos.";

/**
 * Browser side: a LiveKit audio TrackProcessor that routes the mic through a
 * GainNode (after the browser's echo cancellation / noise suppression, which
 * run in getUserMedia) and measures the mic level. `setGain` is driven by
 * duckStep from the sidechain level.
 */
export class MicDuckProcessor {
  readonly name = 'mic-duck';
  processedTrack?: MediaStreamTrack;
  private ctx: AudioContext | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  private gain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private buf: Float32Array<ArrayBuffer> | null = null;

  async init(opts: { track: MediaStreamTrack; audioContext: AudioContext }): Promise<void> {
    this.ctx = opts.audioContext;
    this.src = this.ctx.createMediaStreamSource(new MediaStream([opts.track]));
    this.gain = this.ctx.createGain();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.buf = new Float32Array(this.analyser.fftSize);
    const dest = this.ctx.createMediaStreamDestination();
    this.src.connect(this.analyser);
    this.src.connect(this.gain).connect(dest);
    this.processedTrack = dest.stream.getAudioTracks()[0];
  }

  async restart(opts: { track: MediaStreamTrack; audioContext: AudioContext }): Promise<void> {
    await this.destroy();
    await this.init(opts);
  }

  async destroy(): Promise<void> {
    try {
      this.src?.disconnect();
      this.gain?.disconnect();
    } catch {
      /* already gone */
    }
    this.processedTrack?.stop();
    this.src = this.gain = this.analyser = null;
    this.processedTrack = undefined;
  }

  micDb(): number {
    if (!this.analyser || !this.buf) return -120;
    this.analyser.getFloatTimeDomainData(this.buf);
    return rmsDb(this.buf);
  }

  setGain(g: number): void {
    if (!this.gain || !this.ctx) return;
    // ~10 ms attack when ducking, ~120 ms release.
    this.gain.gain.setTargetAtTime(g, this.ctx.currentTime, g < this.gain.gain.value ? 0.01 : 0.12);
  }
}

/** Level of a local MediaStreamTrack (the share's computer sound in the browser path). */
export function trackLevelMeter(ctx: AudioContext, track: MediaStreamTrack): { db: () => number; stop: () => void } {
  const src = ctx.createMediaStreamSource(new MediaStream([track]));
  const an = ctx.createAnalyser();
  an.fftSize = 1024;
  const buf = new Float32Array(an.fftSize);
  src.connect(an);
  return {
    db: () => {
      an.getFloatTimeDomainData(buf);
      return rmsDb(buf);
    },
    stop: () => {
      try {
        src.disconnect();
      } catch {
        /* gone */
      }
    },
  };
}
