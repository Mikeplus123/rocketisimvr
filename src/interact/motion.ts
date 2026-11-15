/**
 * Hand motion maths (pure, no three.js): throw velocity averaging and the velocity drive that
 * makes a held body chase the hand (so it still collides instead of teleporting).
 */
export type V3 = [number, number, number];
export type Q4 = [number, number, number, number]; // x y z w

export const THROW_FRAMES = 5;
export const THROW_BOOST = 1.2;

export function qMul(a: Q4, b: Q4): Q4 {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
export const qInv = (q: Q4): Q4 => [-q[0], -q[1], -q[2], q[3]];

/** Rotation vector (axis * angle, rad) that takes `from` to `to` (shortest way). */
export function rotVec(from: Q4, to: Q4): V3 {
  let d = qMul(to, qInv(from));
  if (d[3] < 0) d = [-d[0], -d[1], -d[2], -d[3]];
  const s = Math.hypot(d[0], d[1], d[2]);
  if (s < 1e-9) return [0, 0, 0];
  const ang = 2 * Math.atan2(s, d[3]);
  return [(d[0] / s) * ang, (d[1] / s) * ang, (d[2] / s) * ang];
}

/** Ring of the last hand poses; release velocity = average over the last 5 frames x 1.2. */
export class ThrowTracker {
  private frames: Array<{ p: V3; q: Q4; dt: number }> = [];

  reset(): void {
    this.frames.length = 0;
  }

  push(p: V3, q: Q4, dt: number): void {
    this.frames.push({ p: [...p] as V3, q: [...q] as Q4, dt });
    // one extra pose: 5 frame intervals need 6 samples
    if (this.frames.length > THROW_FRAMES + 1) this.frames.shift();
  }

  velocity(boost = THROW_BOOST): { lin: V3; ang: V3 } {
    const f = this.frames;
    if (f.length < 2) return { lin: [0, 0, 0], ang: [0, 0, 0] };
    let t = 0;
    const ang: V3 = [0, 0, 0];
    for (let i = 1; i < f.length; i++) {
      t += f[i].dt;
      const r = rotVec(f[i - 1].q, f[i].q);
      ang[0] += r[0];
      ang[1] += r[1];
      ang[2] += r[2];
    }
    if (t <= 0) return { lin: [0, 0, 0], ang: [0, 0, 0] };
    const a = f[0].p;
    const b = f[f.length - 1].p;
    const k = boost / t;
    return { lin: [(b[0] - a[0]) * k, (b[1] - a[1]) * k, (b[2] - a[2]) * k], ang: [ang[0] * k, ang[1] * k, ang[2] * k] };
  }
}

/** Linear velocity that closes most of the gap to the target in one step, clamped. */
export function driveLinear(cur: V3, target: V3, dt: number, gain = 0.6, max = 14): V3 {
  const k = gain / Math.max(dt, 1e-4);
  const v: V3 = [(target[0] - cur[0]) * k, (target[1] - cur[1]) * k, (target[2] - cur[2]) * k];
  const s = Math.hypot(v[0], v[1], v[2]);
  if (s > max) {
    v[0] *= max / s;
    v[1] *= max / s;
    v[2] *= max / s;
  }
  return v;
}

/** Angular velocity toward the target orientation, clamped (rad/s). */
export function driveAngular(cur: Q4, target: Q4, dt: number, gain = 0.6, max = 40): V3 {
  const r = rotVec(cur, target);
  const k = gain / Math.max(dt, 1e-4);
  const v: V3 = [r[0] * k, r[1] * k, r[2] * k];
  const s = Math.hypot(v[0], v[1], v[2]);
  if (s > max) {
    v[0] *= max / s;
    v[1] *= max / s;
    v[2] *= max / s;
  }
  return v;
}
