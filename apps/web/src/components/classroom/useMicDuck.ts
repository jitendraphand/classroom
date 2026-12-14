'use client';
/**
 * B1 on the web teacher: while a share sends computer (tab) sound, duck the
 * teacher mic when that sound is loud and the teacher is not talking over it
 * (speaker bleed → students hear the video twice). See lib/micDuck.ts.
 */
import { useEffect, useRef } from 'react';
import { Track, type LocalAudioTrack, type LocalParticipant } from 'livekit-client';
import { DUCK_IDLE, HEADPHONES_HINT, MicDuckProcessor, duckStep, trackLevelMeter } from '@/lib/micDuck';
import { VoiceProcessor, requestVoiceRepublish } from '@/lib/audio/voiceProcessor';
import { silenceMutedMic } from './localPublish';

export function useMicDuck(enabled: boolean, participant: LocalParticipant | undefined, shareAudio: () => LocalAudioTrack | null, onHint: (text: string) => void) {
  const hintRef = useRef(onHint);
  hintRef.current = onHint;
  const shareRef = useRef(shareAudio);
  shareRef.current = shareAudio;
  useEffect(() => {
    if (!enabled || !participant) return;
    type Ctl = { micDb: () => number; setGain: (g: number) => void };
    let active: {
      mic: LocalAudioTrack;
      share: LocalAudioTrack;
      ctx: AudioContext;
      ctl: Ctl;
      /** The voice chain's own processor when the duck runs inside it; null: own MicDuckProcessor. */
      voice: VoiceProcessor | null;
      own: MicDuckProcessor | null;
      stopMeter: () => void;
      timer: number;
    } | null = null;
    let busy = false;
    let hinted = false;
    const detach = async () => {
      const a = active;
      active = null;
      if (!a) return;
      window.clearInterval(a.timer);
      a.stopMeter();
      if (a.voice) {
        // Dec 14: the duck ran inside the voice chain; just open it again.
        a.voice.setDuckGain(1);
        await a.ctx.close().catch(() => undefined);
        return;
      }
      await a.mic.stopProcessor().catch(() => undefined);
      await a.ctx.close().catch(() => undefined);
      // Removing a processor puts the mic back on the sender: a muted mic
      // must stay silent (Dec 6, #113).
      if (a.mic.isMuted) await silenceMutedMic(a.mic);
      // The plain duck processor replaced the mic's processing; republish it
      // with the full chain (echo audit, Nov 25).
      if (participant.getTrackPublication(Track.Source.Microphone)?.track === a.mic) requestVoiceRepublish();
    };
    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const mic = (participant.getTrackPublication(Track.Source.Microphone)?.track as LocalAudioTrack | undefined) ?? null;
        const share = shareRef.current();
        // Only while the teacher talks: a muted mic is never processed (a new
        // processor would put it back on the sender, Dec 6 #113).
        const want = !!mic && !mic.isMuted && !!share && share.mediaStreamTrack?.readyState === 'live';
        const proc = mic?.getProcessor();
        const voice = proc instanceof VoiceProcessor ? proc : null;
        // The voice chain was rebuilt (settings change, republish): follow it.
        const stale = !!active && (active.voice ? active.voice !== voice : !!voice && active.own !== proc);
        if (active && (!want || active.mic !== mic || active.share !== share || stale)) await detach();
        if (want && !active && mic && share) {
          const ctx = new AudioContext({ latencyHint: 'interactive' });
          if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
          let ctl: Ctl;
          let own: MicDuckProcessor | null = null;
          if (voice) {
            // Dec 14: duck inside the voice chain, so noise removal and voice
            // focus stay on while the teacher shares sound.
            ctl = { micDb: () => voice.duckMicDb(), setGain: (g) => voice.setDuckGain(g) };
          } else {
            mic.setAudioContext(ctx);
            own = new MicDuckProcessor();
            await mic.setProcessor(own as never);
            const p = own;
            ctl = { micDb: () => p.micDb(), setGain: (g) => p.setGain(g) };
          }
          const meter = trackLevelMeter(ctx, share.mediaStreamTrack);
          let state = DUCK_IDLE;
          const timer = window.setInterval(() => {
            const next = duckStep(state, meter.db(), ctl.micDb(), performance.now());
            if (next.gain !== state.gain) ctl.setGain(next.gain);
            if (next.everDucked && !hinted) {
              hinted = true;
              hintRef.current(HEADPHONES_HINT);
            }
            state = next;
          }, 50);
          active = { mic, share, ctx, ctl, voice, own, stopMeter: meter.stop, timer };
        }
      } catch (e) {
        console.warn('mic duck', e); // never block the mic
      } finally {
        busy = false;
      }
    };
    const iv = window.setInterval(() => void check(), 700);
    void check();
    return () => {
      window.clearInterval(iv);
      void detach();
    };
  }, [enabled, participant]);
}
