/**
 * Two-body orbit maths in the flight plane (2D, Earth's centre at the origin).
 * Pure functions, no Three.js.
 */

export interface OrbitElements {
  /** Semi-major axis (m). Negative for an escape trajectory. */
  a: number;
  /** Eccentricity: 0 = circle, < 1 = ellipse, >= 1 = escape. */
  e: number;
  /** Lowest / highest distance from Earth's centre (m). `ra` is Infinity on escape. */
  rp: number;
  ra: number;
  /** Altitudes above the surface (m). */
  periAlt: number;
  apoAlt: number;
  /** Seconds per revolution (Infinity on escape). */
  period: number;
  /** Specific angular momentum (m^2/s); > 0 = eastwards (counter-clockwise). */
  h: number;
  /** Specific orbital energy (J/kg). */
  energy: number;
  /** Direction of the lowest point, as an angle in the flight plane (rad). */
  argPe: number;
  /** Angle travelled since the lowest point, in the direction of motion (rad, -pi..pi). */
  trueAnomaly: number;
  /** Seconds until the highest / lowest point (Infinity when it is never reached). */
  timeToApo: number;
  timeToPeri: number;
  /** Closed path around the Earth (e < 1). */
  bound: boolean;
}

const TWO_PI = Math.PI * 2;

export function orbitElements(
  x: number, y: number, vx: number, vy: number, mu: number, bodyRadius: number,
): OrbitElements {
  const r = Math.hypot(x, y);
  const v2 = vx * vx + vy * vy;
  const h = x * vy - y * vx;
  const energy = v2 / 2 - mu / r;
  const rv = x * vx + y * vy;
  // eccentricity vector points at the lowest point of the orbit
  const ex = ((v2 - mu / r) * x - rv * vx) / mu;
  const ey = ((v2 - mu / r) * y - rv * vy) / mu;
  const e = Math.hypot(ex, ey);
  const a = Math.abs(energy) < 1e-9 ? Infinity : -mu / (2 * energy);
  const bound = e < 1 && energy < 0;
  const p = (h * h) / mu;
  const rp = p / (1 + e);
  const ra = bound ? p / (1 - e) : Infinity;
  const argPe = e > 1e-9 ? Math.atan2(ey, ex) : Math.atan2(y, x);
  const dir = h >= 0 ? 1 : -1;
  let nu = (Math.atan2(y, x) - argPe) * dir;
  nu = Math.atan2(Math.sin(nu), Math.cos(nu));
  let period = Infinity;
  let timeToApo = Infinity;
  let timeToPeri = Infinity;
  if (bound) {
    const n = Math.sqrt(mu / (a * a * a));
    period = TWO_PI / n;
    const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
    let M = E - e * Math.sin(E);
    if (M < 0) M += TWO_PI;
    timeToPeri = (TWO_PI - M) / n;
    timeToApo = M <= Math.PI ? (Math.PI - M) / n : (3 * Math.PI - M) / n;
  } else if (rv < 0) {
    // falling towards the lowest point of an escape path: rough estimate
    timeToPeri = (r - rp) / Math.max(1, Math.sqrt(v2));
  }
  return {
    a, e, rp, ra, periAlt: rp - bodyRadius, apoAlt: ra - bodyRadius, period, h, energy, argPe,
    trueAnomaly: nu, timeToApo, timeToPeri, bound,
  };
}

/** Speed of a circular orbit at the given distance from the centre (m/s). */
export function circularSpeed(r: number, mu: number): number {
  return Math.sqrt(mu / r);
}

/** Distance from the centre at a true anomaly (m). */
export function radiusAt(el: OrbitElements, nu: number, mu: number): number {
  return (el.h * el.h) / mu / (1 + el.e * Math.cos(nu));
}

/**
 * Points of the predicted path, starting at the current position and going
 * forward until the path closes (one full orbit) or hits the surface.
 * Returns [x0, y0, x1, y1, ...] in the flight plane.
 */
export function predictPath(el: OrbitElements, mu: number, bodyRadius: number, points = 180): { path: number[]; impact: boolean } {
  const out: number[] = [];
  const dir = el.h >= 0 ? 1 : -1;
  const p = (el.h * el.h) / mu;
  const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
  const start = el.trueAnomaly;
  // true anomaly at which the path meets the surface (only when the lowest point is underground)
  const hit = el.rp < bodyRadius ? Math.acos(clamp1((p / bodyRadius - 1) / Math.max(1e-9, el.e))) : null;
  let end: number;
  let impact = false;
  if (el.bound) {
    if (hit === null) {
      end = start + TWO_PI;
    } else {
      // climbing: over the top and down the far side; falling: straight to the hit point
      end = start >= 0 ? TWO_PI - hit : -hit;
      impact = true;
    }
  } else if (hit !== null && start < 0) {
    end = -hit;
    impact = true;
  } else {
    // escape path: draw out towards the asymptote
    end = Math.max(start, Math.acos(clamp1(-1 / Math.max(1, el.e))) - 0.02);
  }
  if (end < start) end = start;
  for (let i = 0; i <= points; i++) {
    const nu = start + ((end - start) * i) / points;
    const r = p / (1 + el.e * Math.cos(nu));
    if (!isFinite(r) || r <= 0 || r > 1e9) break;
    const ang = el.argPe + nu * dir;
    out.push(r * Math.cos(ang), r * Math.sin(ang));
  }
  return { path: out, impact };
}
