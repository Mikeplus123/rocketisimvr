/**
 * Invisible hit zones (pure, no three.js). A zone is a sphere around a control's handle; a lever's
 * handle slides, so its zone centre runs along a segment. Each zone wants to be big (3x the visual
 * size, at least 6 cm across) but only grows into free space: it is capped at half the distance to
 * its nearest neighbour minus 0.5 cm, so two zones never overlap wherever the handles are.
 */
import type { V3 } from './motion';

/** Gap kept between neighbouring zones (m), on each side. */
export const ZONE_GAP = 0.005;
/** Smallest wanted zone radius (6 cm across). */
export const MIN_HIT_R = 0.03;
/** Wanted radius for touch controls: 3x the visual half-size. */
export const HIT_SCALE = 3;
/** Grab zone of levers and sticks (10 cm sphere round the handle) before capping. */
export const GRAB_R = 0.1;

export interface ZoneSpec {
  id: string;
  /** Zone centre path: from a to b (a point when a == b). */
  a: V3;
  b: V3;
  /** Radius it would like (m). */
  want: number;
  /** Extra wander of the centre off the segment (stick tilt), m. */
  extent?: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/** Wanted radius of a touch control from its visual half-size. */
export const wantTouch = (visualHalf: number): number => Math.max(MIN_HIT_R, HIT_SCALE * visualHalf);

/** Shortest distance between segments p0-p1 and q0-q1. */
export function segDist(p0: V3, p1: V3, q0: V3, q1: V3): number {
  const d1 = sub(p1, p0);
  const d2 = sub(q1, q0);
  const r = sub(p0, q0);
  const a = dot(d1, d1);
  const e = dot(d2, d2);
  const f = dot(d2, r);
  let s = 0;
  let t = 0;
  if (a <= 1e-12 && e <= 1e-12) {
    s = t = 0;
  } else if (a <= 1e-12) {
    t = clamp01(f / e);
  } else {
    const c = dot(d1, r);
    if (e <= 1e-12) s = clamp01(-c / a);
    else {
      const b = dot(d1, d2);
      const den = a * e - b * b;
      s = den > 1e-12 ? clamp01((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp01(-c / a);
      } else if (t > 1) {
        t = 1;
        s = clamp01((b - c) / a);
      }
    }
  }
  const x = p0[0] + d1[0] * s - (q0[0] + d2[0] * t);
  const y = p0[1] + d1[1] * s - (q0[1] + d2[1] * t);
  const z = p0[2] + d1[2] * s - (q0[2] + d2[2] * t);
  return Math.hypot(x, y, z);
}

/** Closest approach of two zone centres anywhere along their paths. */
export function zoneGap(a: ZoneSpec, b: ZoneSpec): number {
  return segDist(a.a, a.b, b.a, b.b) - (a.extent ?? 0) - (b.extent ?? 0);
}

/** Final radius per zone: what it wants, capped at half the gap to the nearest neighbour minus 0.5 cm. */
export function capZones(specs: ZoneSpec[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of specs) {
    let r = s.want;
    for (const o of specs) {
      if (o === s) continue;
      r = Math.min(r, zoneGap(s, o) / 2 - ZONE_GAP);
    }
    out.set(s.id, Math.max(0.005, r));
  }
  return out;
}

/** Pairs of zones that can touch (for tests): "a / b". */
export function zoneOverlaps(specs: ZoneSpec[], radii: Map<string, number>): string[] {
  const bad: string[] = [];
  for (let i = 0; i < specs.length; i++) {
    for (let j = i + 1; j < specs.length; j++) {
      const a = specs[i];
      const b = specs[j];
      if (radii.get(a.id)! + radii.get(b.id)! >= zoneGap(a, b) - 1e-9) bad.push(`${a.id} / ${b.id}`);
    }
  }
  return bad;
}

/** Farthest / nearest point of a zone from a reference point (reach checks). */
export function zoneReach(s: ZoneSpec, r: number, eye: V3 = [0, 0, 0]): { near: number; far: number } {
  const da = Math.hypot(...sub(s.a, eye));
  const db = Math.hypot(...sub(s.b, eye));
  const ex = (s.extent ?? 0) + r;
  // nearest point of the segment to the eye
  const d = sub(s.b, s.a);
  const L = dot(d, d);
  const t = L > 1e-12 ? clamp01(dot(sub(eye, s.a), d) / L) : 0;
  const dn = Math.hypot(...sub([s.a[0] + d[0] * t, s.a[1] + d[1] * t, s.a[2] + d[2] * t], eye));
  return { near: dn - ex, far: Math.max(da, db) + ex };
}
