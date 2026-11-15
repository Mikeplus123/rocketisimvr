/** Buffer maths for the audio engine (pure: works on Float32Array channels, testable without Web Audio). */

export const LOOP_OVERLAP = 0.3;

/** First and one-past-last sample above the threshold in any channel (silence trimmed at both ends). */
export function trimBounds(channels: Float32Array[], threshold = 0.004): { start: number; end: number } {
  const n = channels[0]?.length ?? 0;
  let start = n;
  let end = 0;
  for (const ch of channels) {
    let a = 0;
    while (a < n && Math.abs(ch[a]) <= threshold) a++;
    let b = n;
    while (b > a && Math.abs(ch[b - 1]) <= threshold) b--;
    if (a < start) start = a;
    if (b > end) end = b;
  }
  if (start >= end) return { start: 0, end: 0 };
  return { start, end };
}

export function trimSilence(channels: Float32Array[], threshold = 0.004): Float32Array[] {
  const { start, end } = trimBounds(channels, threshold);
  return channels.map((c) => c.slice(start, end));
}

/**
 * Seamless loop from any sound: the last `overlap` seconds are crossfaded (equal power) into the
 * first ones, so the end of the result flows into its start. Result is `overlap` shorter.
 */
export function makeLoop(channels: Float32Array[], sampleRate: number, overlap = LOOP_OVERLAP): Float32Array[] {
  const n = channels[0]?.length ?? 0;
  const ov = Math.min(Math.floor(overlap * sampleRate), Math.floor(n / 2));
  if (ov <= 0) return channels.map((c) => c.slice());
  const len = n - ov;
  return channels.map((c) => {
    const out = c.slice(0, len);
    for (let i = 0; i < ov; i++) {
      const k = (i + 0.5) / ov;
      out[i] = c[i] * Math.sin((k * Math.PI) / 2) + c[len + i] * Math.cos((k * Math.PI) / 2);
    }
    return out;
  });
}

export interface FitPlan {
  /** Loop the (loop-processed) buffer, or play it once and cut. */
  loop: boolean;
  /** Seconds to play in total. */
  duration: number;
  /** Fade-out length at the end (s). */
  fade: number;
  /** Whole + partial passes through the looped buffer. */
  passes: number;
}

/** `fit(duration)`: loop if the sound is too short, cut with a fade-out if too long. */
export function fitPlan(bufferDur: number, wanted: number, overlap = LOOP_OVERLAP): FitPlan {
  const fade = Math.min(0.25, wanted / 4);
  if (bufferDur >= wanted) return { loop: false, duration: wanted, fade: bufferDur - wanted < 0.01 ? 0 : fade, passes: wanted / bufferDur };
  const loopDur = Math.max(1e-3, bufferDur - Math.min(overlap, bufferDur / 2));
  return { loop: true, duration: wanted, fade, passes: wanted / loopDur };
}

/**
 * Schedule a sound so its sync point lands on `eventTime` (AudioContext clock).
 * If it should have started already, start now with an offset into the buffer.
 */
export function syncStart(eventTime: number, syncPoint: number, now: number): { when: number; offset: number } {
  const when = eventTime - syncPoint;
  if (when >= now) return { when, offset: 0 };
  return { when: now, offset: now - when };
}

/** Engine lowpass cutoff (Hz) from air density relative to sea level: muffled in thin air, only rumble in vacuum. */
export function engineCutoff(density: number): number {
  const d = Math.max(0, Math.min(1, density));
  return 140 * Math.pow(18000 / 140, Math.sqrt(d));
}

/** Engine loop gain and pitch from throttle 0..1. */
export function engineVoice(throttle: number): { gain: number; rate: number } {
  const t = Math.max(0, Math.min(1, throttle));
  return { gain: t <= 0 ? 0 : 0.25 + 0.75 * t, rate: 0.75 + 0.45 * t };
}
