/** Minimal tween manager for short one-off animations. */

export type Ease = (t: number) => number;

export const ease = {
  linear: (t: number) => t,
  outCubic: (t: number) => 1 - (1 - t) ** 3,
  inOutCubic: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  outQuad: (t: number) => 1 - (1 - t) * (1 - t),
  /** Overshoots slightly then settles: the "clunk into place" curve. */
  outBack: (s = 1.70158) => (t: number) => 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2,
  outBounce: (t: number) => {
    const n = 7.5625;
    const d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  },
};

interface Tween {
  t: number;
  duration: number;
  delay: number;
  ease: Ease;
  update: (k: number) => void;
  done?: () => void;
}

const active: Tween[] = [];

export function tween(
  duration: number,
  update: (k: number) => void,
  opts: { ease?: Ease; delay?: number; done?: () => void } = {},
): void {
  active.push({ t: 0, duration, delay: opts.delay ?? 0, ease: opts.ease ?? ease.outCubic, update, done: opts.done });
  if (!opts.delay) update(0);
}

export function updateTweens(dt: number): void {
  for (let i = active.length - 1; i >= 0; i--) {
    const tw = active[i];
    if (tw.delay > 0) {
      tw.delay -= dt;
      continue;
    }
    tw.t += dt;
    const k = Math.min(1, tw.t / tw.duration);
    tw.update(tw.ease(k));
    if (k >= 1) {
      active.splice(i, 1);
      tw.done?.();
    }
  }
}

/** Frame-rate independent exponential smoothing factor. */
export function damp(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}
