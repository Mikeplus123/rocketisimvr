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
  cancelled: boolean;
  t: number;
  duration: number;
  delay: number;
  ease: Ease;
  update: (k: number) => void;
  done?: () => void;
}

const active: Tween[] = [];

export interface TweenHandle {
  /** Stops the tween where it is; `done` is not called. */
  cancel(): void;
  readonly finished: boolean;
}

export function tween(
  duration: number,
  update: (k: number) => void,
  opts: { ease?: Ease; delay?: number; done?: () => void } = {},
): TweenHandle {
  const tw: Tween = { cancelled: false, t: 0, duration, delay: opts.delay ?? 0, ease: opts.ease ?? ease.outCubic, update, done: opts.done };
  active.push(tw);
  if (!opts.delay) update(tw.ease(0));
  return {
    cancel: () => {
      tw.cancelled = true;
    },
    get finished() {
      return tw.cancelled || tw.t >= tw.duration;
    },
  };
}

export function updateTweens(dt: number): void {
  for (let i = active.length - 1; i >= 0; i--) {
    const tw = active[i];
    if (tw.cancelled) {
      active.splice(i, 1);
      continue;
    }
    if (tw.delay > 0) {
      tw.delay -= dt;
      continue;
    }
    tw.t += dt;
    const k = tw.duration > 0 ? Math.min(1, tw.t / tw.duration) : 1;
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
