/**
 * VR aiming (pure): cone cast with 3 deg tolerance, target hysteresis (kept until 5 deg off),
 * and the 10 cm near-grab sphere where the nearest object wins.
 */
import type { V3 } from './motion';

export const AIM_CONE = (3 * Math.PI) / 180;
export const AIM_KEEP = (5 * Math.PI) / 180;
export const RAY_LENGTH = 1.2;
export const RAY_OPACITY = 0.4;
export const NEAR_GRAB = 0.1;

export interface AimTarget {
  id: string;
  pos: V3;
  r: number;
}

/** Angle (rad) by which the ray misses the sphere (0 = hits) and the distance along the ray. */
export function aimMiss(origin: V3, dir: V3, pos: V3, r: number): { miss: number; t: number } {
  const x = pos[0] - origin[0];
  const y = pos[1] - origin[1];
  const z = pos[2] - origin[2];
  const d = Math.hypot(x, y, z);
  if (d <= r) return { miss: 0, t: 0 };
  const t = x * dir[0] + y * dir[1] + z * dir[2];
  const ang = Math.acos(Math.max(-1, Math.min(1, t / d)));
  return { miss: Math.max(0, ang - Math.asin(r / d)), t };
}

export interface AimHit {
  id: string;
  t: number;
  changed: boolean;
}

export class Aimer {
  current: string | null = null;

  pick(origin: V3, dir: V3, targets: AimTarget[], reach: number): AimHit | null {
    let best: AimTarget | null = null;
    let bestT = 0;
    let bestMiss = Infinity;
    for (const tg of targets) {
      const { miss, t } = aimMiss(origin, dir, tg.pos, tg.r);
      if (t < 0 || t > reach + tg.r) continue;
      // hysteresis: the current target stays until it is 5 deg off
      if (tg.id === this.current && miss <= AIM_KEEP) {
        return { id: tg.id, t, changed: false };
      }
      if (miss > AIM_CONE) continue;
      if (miss < bestMiss - 1e-9 || (Math.abs(miss - bestMiss) <= 1e-9 && t < bestT)) {
        best = tg;
        bestT = t;
        bestMiss = miss;
      }
    }
    if (!best) {
      this.current = null;
      return null;
    }
    const changed = best.id !== this.current;
    this.current = best.id;
    return { id: best.id, t: bestT, changed };
  }
}

/** Near grab: objects whose surface is within 10 cm of the hand; the nearest wins. */
export function nearGrab(hand: V3, targets: AimTarget[], radius = NEAR_GRAB): string | null {
  let best: string | null = null;
  let bestD = radius;
  for (const tg of targets) {
    const d = Math.hypot(tg.pos[0] - hand[0], tg.pos[1] - hand[1], tg.pos[2] - hand[2]) - tg.r;
    if (d < bestD) {
      bestD = d;
      best = tg.id;
    }
  }
  return best;
}

/** Laser length: the short stub, or out to the hit. */
export const rayLength = (hitT: number | null): number => (hitT === null ? RAY_LENGTH * 0.35 : Math.max(0.05, hitT));
