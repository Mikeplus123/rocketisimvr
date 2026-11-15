/** Capsule hull numbers shared by the cockpit model and the zero-g cabin layout (cabin frame: eye at the origin, -Z = nose). */
import * as THREE from 'three';

/** Wall profile (radius, station along the lathe axis): wide at the back, narrowing to the nose. */
export const WALL: Array<[number, number]> = [[1.12, -1.0], [1.22, -0.62], [1.2, -0.2], [1.05, 0.2], [0.83, 0.55], [0.6, 0.82]];
/** The capsule axis runs this far below the seated eye. */
export const AXIS_Y = -0.15;

export function wallPoints(): THREE.Vector2[] {
  return new THREE.SplineCurve(WALL.map(([r, y]) => new THREE.Vector2(r, y))).getPoints(14);
}

/** Cupola opening: a gap in the wall band between two profile points, centred at angle `phi` (pi = floor). */
export const CUPOLA = { phi: Math.PI + 0.75, half: 0.26, i0: 2, i1: 6 };

/** Lathe coords (r, phi, station) -> cabin frame. */
export function wallPoint(r: number, phi: number, station: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(r * Math.sin(phi), AXIS_Y + r * Math.cos(phi), -station);
}

/** Centre of the cupola opening, its inward normal, and its size along / across the wall. */
export function cupolaFrame(): { pos: THREE.Vector3; normal: THREE.Vector3; along: number; across: number } {
  const p = wallPoints();
  const a = p[CUPOLA.i0];
  const b = p[CUPOLA.i1];
  const r = (a.x + b.x) / 2;
  return {
    pos: wallPoint(r, CUPOLA.phi, (a.y + b.y) / 2),
    normal: new THREE.Vector3(-Math.sin(CUPOLA.phi), -Math.cos(CUPOLA.phi), 0),
    along: Math.abs(b.y - a.y),
    across: 2 * r * Math.sin(CUPOLA.half),
  };
}
