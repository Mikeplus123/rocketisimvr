/**
 * Zero-g movement maths (pure): grab-and-pull body, soft cabin bounds, Verlet tether,
 * gas pack, wrist-twist counter, "is the camera aimed at Earth".
 */
export type V3 = [number, number, number];

export interface Box {
  min: V3;
  max: V3;
}

/** The floating player. Positions are in the cabin frame; hand positions in the body (rig) frame. */
export class FloatBody {
  pos: V3 = [0, 0, 0];
  vel: V3 = [0, 0, 0];
  /** Very low damping: momentum is kept (1/s). */
  damping = 0.04;
  private last: V3 | null = null;

  get gripping(): boolean {
    return this.last !== null;
  }

  grab(hand: V3): void {
    this.last = [...hand] as V3;
    this.vel = [0, 0, 0];
  }

  /** While gripping a rail or wall: the body moves opposite to the hand. */
  pull(hand: V3): void {
    if (!this.last) return;
    for (let i = 0; i < 3; i++) {
      this.pos[i] -= hand[i] - this.last[i];
      this.last[i] = hand[i];
    }
  }

  /** Let go: keep the momentum (hand velocity average, body frame). */
  release(handVel: V3): void {
    if (!this.last) return;
    this.last = null;
    this.vel = [-handVel[0], -handVel[1], -handVel[2]];
  }

  /** Thrust (desktop keys, gas puffs). */
  push(dv: V3): void {
    for (let i = 0; i < 3; i++) this.vel[i] += dv[i];
  }

  step(dt: number, clamp: (pos: V3, vel: V3) => void): void {
    if (!this.last) for (let i = 0; i < 3; i++) this.pos[i] += this.vel[i] * dt;
    const k = Math.exp(-this.damping * dt);
    for (let i = 0; i < 3; i++) this.vel[i] *= k;
    clamp(this.pos, this.vel);
  }
}

/** Soft bounce off the walls of a box: pushed back inside, velocity reflected and damped. */
export function softBox(b: Box, bounce = 0.35): (pos: V3, vel: V3) => void {
  return (pos, vel) => {
    for (let i = 0; i < 3; i++) {
      if (pos[i] < b.min[i]) {
        pos[i] = b.min[i];
        if (vel[i] < 0) vel[i] = -vel[i] * bounce;
      } else if (pos[i] > b.max[i]) {
        pos[i] = b.max[i];
        if (vel[i] > 0) vel[i] = -vel[i] * bounce;
      }
    }
  };
}

export const TETHER_LENGTH = 15;
export const TETHER_SEGMENTS = 20;

/** Verlet rope from the hatch to the astronaut; at full length it pulls back. */
export class Tether {
  readonly pts: Float64Array;
  private prev: Float64Array;
  readonly seg: number;

  constructor(anchor: V3, readonly length = TETHER_LENGTH, readonly n = TETHER_SEGMENTS) {
    this.pts = new Float64Array((n + 1) * 3);
    this.prev = new Float64Array((n + 1) * 3);
    this.seg = length / n;
    for (let i = 0; i <= n; i++) {
      this.pts.set(anchor, i * 3);
      this.prev.set(anchor, i * 3);
    }
  }

  /**
   * Advance the rope between `anchor` and `end`. Returns how far the end must be pulled
   * back toward the anchor because the tether is at full length (zero vector when slack).
   */
  step(anchor: V3, end: V3, drag = 0.985): { pull: V3; taut: boolean } {
    const p = this.pts;
    const q = this.prev;
    const n = this.n;
    for (let i = 3; i < n * 3; i++) {
      const v = (p[i] - q[i]) * drag;
      q[i] = p[i];
      p[i] += v;
    }
    for (let it = 0; it < 12; it++) {
      p.set(anchor, 0);
      p.set(end, n * 3);
      for (let i = 0; i < n; i++) {
        const a = i * 3;
        const b = a + 3;
        const dx = p[b] - p[a];
        const dy = p[b + 1] - p[a + 1];
        const dz = p[b + 2] - p[a + 2];
        const d = Math.hypot(dx, dy, dz);
        if (d <= this.seg || d < 1e-9) continue; // a rope only pulls
        const k = ((d - this.seg) / d) * 0.5;
        const wa = i === 0 ? 0 : 1;
        const wb = i === n - 1 ? 0 : 1;
        const s = wa + wb === 0 ? 0 : 2 / (wa + wb);
        p[a] += dx * k * wa * s;
        p[a + 1] += dy * k * wa * s;
        p[a + 2] += dz * k * wa * s;
        p[b] -= dx * k * wb * s;
        p[b + 1] -= dy * k * wb * s;
        p[b + 2] -= dz * k * wb * s;
      }
    }
    p.set(anchor, 0);
    p.set(end, n * 3);
    const dx = end[0] - anchor[0];
    const dy = end[1] - anchor[1];
    const dz = end[2] - anchor[2];
    const d = Math.hypot(dx, dy, dz);
    if (d <= this.length) return { pull: [0, 0, 0], taut: false };
    const k = (d - this.length) / d;
    return { pull: [-dx * k, -dy * k, -dz * k], taut: true };
  }
}

/** Apply a taut tether to a body: back inside the length, outward speed removed (slightly reversed). */
export function tetherPull(body: FloatBody, anchor: V3, pull: V3): void {
  let out = 0;
  const dir: V3 = [body.pos[0] - anchor[0], body.pos[1] - anchor[1], body.pos[2] - anchor[2]];
  const d = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  for (let i = 0; i < 3; i++) {
    body.pos[i] += pull[i];
    dir[i] /= d;
    out += body.vel[i] * dir[i];
  }
  if (out > 0) for (let i = 0; i < 3; i++) body.vel[i] -= dir[i] * out * 1.2;
}

/** Cold-gas pack: each puff pushes the body opposite to where the hand points. */
export const PUFFS = 40;
export const PUFF_DV = 0.22;
export class GasPack {
  gas = 1;
  puff(body: FloatBody, aim: V3): boolean {
    if (this.gas <= 0) return false;
    this.gas = Math.max(0, this.gas - 1 / PUFFS);
    body.push([-aim[0] * PUFF_DV, -aim[1] * PUFF_DV, -aim[2] * PUFF_DV]);
    return true;
  }
}

/** Bolt task: every 60 deg of clockwise wrist twist is one "twist"; turning back does not count. */
export const TWIST_STEP = Math.PI / 3;
export class TwistCounter {
  turns = 0;
  private acc = 0;
  constructor(readonly need = 3) {}
  get done(): boolean {
    return this.turns >= this.need;
  }
  /** Feed the twist of this frame (rad, clockwise positive). True when a twist completes. */
  add(angle: number): boolean {
    if (this.done) return false;
    this.acc = Math.max(0, this.acc + angle);
    if (this.acc < TWIST_STEP) return false;
    this.acc = 0;
    this.turns++;
    return true;
  }
  /** Let go between twists: the ratchet keeps what is done. */
  reset(): void {
    this.acc = 0;
  }
}

/** Does a direction hit the Earth? `down` = cosine between the direction and straight down. */
export function aimsAtEarth(down: number, alt: number, earthRadius: number): boolean {
  const limb = Math.asin(Math.min(1, earthRadius / (earthRadius + Math.max(0, alt))));
  return Math.acos(Math.max(-1, Math.min(1, down))) < limb - 0.03;
}
