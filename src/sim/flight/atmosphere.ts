/**
 * US Standard Atmosphere 1976 (NOAA / NASA / USAF).
 *
 * Below 86 km the standard is defined by seven layers with a constant
 * temperature gradient each; the published tables are generated from exactly
 * these equations, so they are evaluated directly here. Above 86 km the
 * published table values are interpolated exponentially up to 140 km, and the
 * air is treated as vacuum beyond that.
 *
 * Pure functions, no Three.js.
 */

export interface Air {
  /** kg/m^3 */
  density: number;
  /** Pa */
  pressure: number;
  /** K */
  temperature: number;
  /** m/s */
  soundSpeed: number;
}

export const SEA_LEVEL_PRESSURE = 101_325;
export const SEA_LEVEL_DENSITY = 1.225;
export const ATMOSPHERE_TOP = 140_000;

const G0 = 9.80665;
/** Specific gas constant of dry air (J/kg/K). */
const R_AIR = 287.053;
const GAMMA = 1.4;
/** Earth radius used by the standard for geopotential height (m). */
const R_GEO = 6_356_766;

/** Layer base geopotential height (m), base temperature (K), lapse rate (K/m), base pressure (Pa). */
const LAYERS: Array<{ h: number; t: number; lapse: number; p: number }> = [];
{
  const bases = [0, 11_000, 20_000, 32_000, 47_000, 51_000, 71_000, 84_852];
  const lapses = [-0.0065, 0, 0.001, 0.0028, 0, -0.0028, -0.002];
  let t = 288.15;
  let p = SEA_LEVEL_PRESSURE;
  for (let i = 0; i < lapses.length; i++) {
    LAYERS.push({ h: bases[i], t, lapse: lapses[i], p });
    const dh = bases[i + 1] - bases[i];
    const t1 = t + lapses[i] * dh;
    p = lapses[i] === 0 ? p * Math.exp((-G0 * dh) / (R_AIR * t)) : p * Math.pow(t1 / t, -G0 / (lapses[i] * R_AIR));
    t = t1;
  }
}

/** Published table values above the layered model: altitude (m), density, pressure, temperature. */
const UPPER: Array<[number, number, number, number]> = [
  [86_000, 6.958e-6, 3.734e-1, 186.87],
  [90_000, 3.416e-6, 1.836e-1, 186.87],
  [100_000, 5.604e-7, 3.201e-2, 195.08],
  [110_000, 9.708e-8, 7.104e-3, 240.0],
  [120_000, 2.222e-8, 2.538e-3, 360.0],
  [130_000, 8.152e-9, 1.251e-3, 469.27],
  [140_000, 3.831e-9, 7.203e-4, 559.63],
];

const VACUUM: Air = { density: 0, pressure: 0, temperature: 559.63, soundSpeed: 474 };

/** Air properties at a geometric altitude above mean sea level (m). */
export function atmosphere(altitude: number, out: Air = { density: 0, pressure: 0, temperature: 0, soundSpeed: 0 }): Air {
  if (altitude >= ATMOSPHERE_TOP) {
    out.density = 0;
    out.pressure = 0;
    out.temperature = VACUUM.temperature;
    out.soundSpeed = VACUUM.soundSpeed;
    return out;
  }
  const z = Math.max(-2000, altitude);
  if (z < 86_000) {
    const h = (R_GEO * z) / (R_GEO + z);
    let i = LAYERS.length - 1;
    while (i > 0 && h < LAYERS[i].h) i--;
    const L = LAYERS[i];
    const dh = h - L.h;
    const t = L.t + L.lapse * dh;
    const p = L.lapse === 0 ? L.p * Math.exp((-G0 * dh) / (R_AIR * L.t)) : L.p * Math.pow(t / L.t, -G0 / (L.lapse * R_AIR));
    out.temperature = t;
    out.pressure = p;
    out.density = p / (R_AIR * t);
    out.soundSpeed = Math.sqrt(GAMMA * R_AIR * t);
    return out;
  }
  let i = 0;
  while (i < UPPER.length - 2 && z >= UPPER[i + 1][0]) i++;
  const a = UPPER[i];
  const b = UPPER[i + 1];
  const k = (z - a[0]) / (b[0] - a[0]);
  out.density = a[1] * Math.pow(b[1] / a[1], k);
  out.pressure = a[2] * Math.pow(b[2] / a[2], k);
  out.temperature = a[3] + (b[3] - a[3]) * k;
  out.soundSpeed = Math.sqrt(GAMMA * R_AIR * out.temperature);
  return out;
}
