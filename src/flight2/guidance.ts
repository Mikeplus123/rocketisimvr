/**
 * Guidance maths for the cockpit (pure): the gravity-turn target, gusts, difficulty,
 * glass-display marker positions, Max-Q needle zones, burn markers.
 */
import { guidancePitch } from '../sim/flight/flightSim';

export type Difficulty = 'easy' | 'normal';

export interface Assist {
  /** Stability assist (the flight computer holds the attitude when the stick is centred). */
  hold: boolean;
  /** Gust strength (rad/s^2 at the reference dynamic pressure). */
  gust: number;
  /** Half-width of the target zone (deg). */
  zone: number;
  /** Multiplier on the structural stress limit. */
  stressLimit: number;
}

export const ASSIST: Record<Difficulty, Assist> = {
  easy: { hold: true, gust: 0.012, zone: 10, stressLimit: 1.3 },
  normal: { hold: false, gust: 0.035, zone: 5, stressLimit: 1 },
};

/** Target pitch (deg above the horizon) from the real gravity-turn profile: straight up, then lean over to flat. */
export function targetPitch(alt: number): number {
  return guidancePitch(alt);
}

const Q_REF = 30_000;

/** Smooth pseudo-random gust -1..1 (sum of incommensurate sines; deterministic). */
export function gustNoise(t: number, seed = 0): number {
  return (Math.sin(t * 1.3 + seed) + 0.6 * Math.sin(t * 2.9 + seed * 1.7 + 1) + 0.35 * Math.sin(t * 6.1 + seed * 0.3 + 2)) / 1.95;
}

/** Angular acceleration (rad/s^2) from wind gusts: scales with dynamic pressure, zero in vacuum. */
export function gustAccel(q: number, t: number, a: Assist, seed = 0): number {
  return a.gust * Math.min(1.5, q / Q_REF) * gustNoise(t, seed);
}

/** Is the nose inside the target zone? */
export function onTarget(pitchDeg: number, alt: number, a: Assist): boolean {
  return Math.abs(pitchDeg - targetPitch(alt)) <= a.zone;
}

/**
 * Glass display: where a direction sits on the window, in metres from its centre.
 * `off` = angle (deg) of the direction above the nose in the flight plane, `eyeDist` = eye to glass.
 * Clamped to the window half-height so markers park at the edge.
 */
export function markerOffset(offDeg: number, eyeDist: number, halfH: number): { y: number; clamped: boolean } {
  const lim = Math.atan2(halfH, eyeDist);
  const a = (offDeg * Math.PI) / 180;
  if (Math.abs(a) >= lim) return { y: Math.sign(a) * halfH, clamped: true };
  return { y: Math.tan(a) * eyeDist, clamped: false };
}

/** Dynamic-pressure needle: 0..1 across the dial, green up to `green`, red above. */
export const Q_GREEN = 0.75;
export function qNeedle(stress: number): { k: number; red: boolean } {
  return { k: Math.max(0, Math.min(1, stress / 1.2)), red: stress > Q_GREEN };
}

/** Circularising burn: start half the burn time before apoapsis. dv needed to circularise at apoapsis. */
export function circularizeDv(mu: number, rApo: number, rPeri: number): number {
  const a = (rApo + rPeri) / 2;
  const vApo = Math.sqrt(mu * (2 / rApo - 1 / a));
  return Math.sqrt(mu / rApo) - vApo;
}

export function burnLead(dv: number, thrust: number, mass: number): number {
  if (thrust <= 0) return 0;
  return (dv * mass) / thrust / 2;
}

/** Time warp steps for the coast lever (value 0..1 -> factor). */
export const WARPS = [1, 10, 100, 1000, 5000];
export function warpFor(lever: number, maxIndex = WARPS.length - 1): number {
  return WARPS[Math.min(maxIndex, Math.round(Math.max(0, Math.min(1, lever)) * (WARPS.length - 1)))];
}
