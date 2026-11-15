/**
 * To the Moon (pure maths): TLI plan + phase angle, wait for the window, lunar capture test.
 * Moon numbers come from the NASA Moon Fact Sheet (src/sim/nasaData.ts / CONFIG.flight.moon).
 */
const TWO_PI = Math.PI * 2;
const wrap2pi = (a: number): number => ((a % TWO_PI) + TWO_PI) % TWO_PI;

/** Moon's sphere of influence (m): a (m / M)^(2/5) = 384,400 km * (0.0123)^0.4. */
export const MOON_SOI = 66_100_000;

/** Seconds from perigee to radius r on an ellipse (a, e). */
export function timeFromPerigee(a: number, e: number, r: number, mu: number): number {
  const cosE = Math.max(-1, Math.min(1, (1 - r / a) / e));
  const E = Math.acos(cosE);
  return (E - e * Math.sin(E)) / Math.sqrt(mu / (a * a * a));
}

export interface TliPlan {
  /** Apoapsis radius of the transfer (m): beyond the Moon for a 3-day trip. */
  ra: number;
  a: number;
  e: number;
  /** Prograde burn from the circular parking orbit (m/s). */
  dv: number;
  /** Coast time to the Moon's distance (s). */
  tof: number;
  /** Angle travelled from the burn point to the meeting point (rad). */
  nu: number;
  /** Phase angle: how far the Moon must be AHEAD of the ship at the burn (rad). */
  phase: number;
}

/**
 * Transfer from a circular orbit of radius r0 that reaches the Moon's distance after `tofWanted`
 * (Apollo: about 3 days). Longer than the slowest (Hohmann) transfer = the Hohmann transfer.
 */
export function tliPlan(r0: number, moonDist: number, moonPeriod: number, mu: number, tofWanted = 3 * 86400): TliPlan {
  const make = (ra: number): TliPlan => {
    const a = (r0 + ra) / 2;
    const e = (ra - r0) / (ra + r0);
    const tof = timeFromPerigee(a, e, moonDist, mu);
    const nu = Math.acos(Math.max(-1, Math.min(1, ((a * (1 - e * e)) / moonDist - 1) / e)));
    return { ra, a, e, dv: Math.sqrt(mu * (2 / r0 - 1 / a)) - Math.sqrt(mu / r0), tof, nu, phase: wrap2pi(nu - (TWO_PI / moonPeriod) * tof) };
  };
  const hohmann = make(moonDist);
  if (tofWanted >= hohmann.tof) return hohmann;
  // a higher apoapsis gets there sooner: bisect
  let lo = moonDist;
  let hi = moonDist * 60;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (make(mid).tof > tofWanted) lo = mid;
    else hi = mid;
  }
  return make((lo + hi) / 2);
}

/** Angle of the Moon ahead of the ship, counter-clockwise (the direction of flight), 0..2 pi. */
export function phaseNow(shipX: number, shipY: number, moonX: number, moonY: number): number {
  return wrap2pi(Math.atan2(moonY, moonX) - Math.atan2(shipY, shipX));
}

/** Seconds until the phase angle is right (the ship laps the Moon at wShip - wMoon rad/s). */
export function waitForWindow(phase: number, wanted: number, wShip: number, wMoon: number): number {
  return wrap2pi(phase - wanted) / (wShip - wMoon);
}

export interface LunarState {
  /** Closed orbit around the Moon that clears the surface and stays inside its sphere of influence. */
  captured: boolean;
  periAlt: number;
  apoAlt: number;
  energy: number;
}

/** Orbit of the ship relative to the Moon from positions / velocities in the Earth frame. */
export function lunarState(x: number, y: number, vx: number, vy: number, mx: number, my: number, mvx: number, mvy: number, muMoon: number, moonRadius: number): LunarState {
  const rx = x - mx;
  const ry = y - my;
  const ux = vx - mvx;
  const uy = vy - mvy;
  const r = Math.hypot(rx, ry);
  const energy = (ux * ux + uy * uy) / 2 - muMoon / r;
  const h = rx * uy - ry * ux;
  const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (muMoon * muMoon)));
  if (energy >= 0) return { captured: false, periAlt: (h * h) / (muMoon * (1 + e)) - moonRadius, apoAlt: Infinity, energy };
  const a = -muMoon / (2 * energy);
  const rp = a * (1 - e);
  const ra = a * (1 + e);
  return { captured: r < MOON_SOI && rp > moonRadius + 10_000 && ra < MOON_SOI, periAlt: rp - moonRadius, apoAlt: ra - moonRadius, energy };
}

/** A good arrival: closest approach between 100 km and 8000 km above the Moon. */
export function goodFlyby(minDist: number, moonRadius: number): boolean {
  return minDist > moonRadius + 100_000 && minDist < moonRadius + 8_000_000;
}

export interface Resources {
  crew: number;
  /** Person-days of supplies on board. */
  supplyDays: number;
  /** Power the mission needs, solar power, battery capacity. */
  powerW: number;
  solarW: number;
  batteryWh: number;
}

/** Supplies and battery (0..1) after `dt` seconds of coasting; `sun` 0..1. */
export function drain(supplies: number, battery: number, dt: number, r: Resources, sun = 1): { supplies: number; battery: number } {
  const s = r.supplyDays > 0 ? supplies - (r.crew * dt) / 86400 / r.supplyDays : supplies;
  const net = r.powerW - r.solarW * sun;
  let b = battery;
  if (r.batteryWh > 0) b = Math.max(0, Math.min(1, battery - (net * dt) / 3600 / r.batteryWh));
  else if (net > 0) b = 0;
  return { supplies: Math.max(0, s), battery: b };
}
