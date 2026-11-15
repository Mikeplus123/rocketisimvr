/** Space scene maths (pure): floating origin, sky colour, satellite orbits, model crossfade, aim dwell. */

export const KM = 1000;
/** Model crossfade: dot + label beyond 5 km, the full model inside ~3.5 km. */
export const MODEL_NEAR_KM = 5;
export const DWELL = 0.3;

/**
 * Floating origin: the sim works in float64 metres around Earth's centre; the scene is drawn in
 * kilometres with the ship at the origin. Subtract in float64 FIRST, then scale.
 */
export function relKm(shipX: number, shipY: number, x: number, y: number, z = 0): [number, number, number] {
  return [(x - shipX) / KM, (y - shipY) / KM, z / KM];
}

/** Sky colour 0..1 rgb and star visibility: blue at the ground, black above ~60 km (daytime). */
export function sky(alt: number, sunUp = 1): { r: number; g: number; b: number; stars: number } {
  // air above you thins out exponentially (scale height ~8.5 km)
  const air = Math.exp(-Math.max(0, alt) / 8500);
  const k = Math.max(0, Math.min(1, air * 1.6)) * Math.max(0, Math.min(1, sunUp));
  return { r: 0.25 * k, g: 0.5 * k, b: 0.92 * k, stars: 1 - Math.min(1, k * 3) };
}

/** Circular orbit in the flight plane: position (m) at sim time t. */
export function orbiterPosition(altKm: number, phase: number, t: number, mu: number, earthRadius: number): { x: number; y: number; r: number; speed: number; period: number } {
  const r = earthRadius + altKm * KM;
  const w = Math.sqrt(mu / (r * r * r));
  const a = phase + w * t;
  return { x: r * Math.cos(a), y: r * Math.sin(a), r, speed: w * r, period: (2 * Math.PI) / w };
}

/** 0 = dot + label only, 1 = model only. */
export function modelFade(distKm: number): number {
  const k = (MODEL_NEAR_KM - distKm) / (MODEL_NEAR_KM * 0.3);
  return Math.max(0, Math.min(1, k));
}

/** Point on a unit sphere mapped like three.js SphereGeometry + an equirectangular texture. */
export function sitePoint(lonDeg: number, latDeg: number): [number, number, number] {
  const lon = (lonDeg * Math.PI) / 180;
  const lat = (latDeg * Math.PI) / 180;
  return [Math.cos(lat) * Math.cos(lon), Math.sin(lat), -Math.cos(lat) * Math.sin(lon)];
}

/** East unit vector at a longitude (same mapping). */
export function siteEast(lonDeg: number): [number, number, number] {
  const lon = (lonDeg * Math.PI) / 180;
  return [-Math.sin(lon), 0, -Math.cos(lon)];
}

/** Aim dwell: becomes true once the same target has been aimed at for 0.3 s. */
export class Dwell {
  target: string | null = null;
  private t = 0;
  private lost = 0;
  /** Returns the id whose card should show (null = none). `keep` s of grace after looking away. */
  update(aimed: string | null, dt: number, keep = 0.4): string | null {
    if (aimed !== null) {
      if (aimed !== this.target) {
        this.target = aimed;
        this.t = 0;
      }
      this.t += dt;
      this.lost = 0;
    } else if (this.target !== null) {
      this.lost += dt;
      if (this.lost > keep) {
        this.target = null;
        this.t = 0;
      }
    }
    return this.target !== null && this.t >= DWELL ? this.target : null;
  }
}
