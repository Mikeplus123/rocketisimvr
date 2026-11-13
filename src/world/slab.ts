/**
 * Thick building pieces. Every wall, floor slab and ceiling is a real box so
 * it lands in the shadow maps from both sides (single planes let the
 * flashlight "x-ray" through). UVs are in world metres so textures tile
 * continuously across neighbouring pieces.
 */
import * as THREE from 'three';

/** Axis-aligned box given by its corners, with world-space tiled UVs (`tile` metres per repeat). */
export function slab(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, tile = 4): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0));
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    if (ax > 0.5) uv.setXY(i, pos.getZ(i) / tile, pos.getY(i) / tile);
    else if (ay > 0.5) uv.setXY(i, pos.getX(i) / tile, pos.getZ(i) / tile);
    else uv.setXY(i, pos.getX(i) / tile, pos.getY(i) / tile);
  }
  return g;
}

/** A rectangular hole in a wall: `a` runs along the wall, `y` up. */
export interface WallOpening {
  a0: number;
  a1: number;
  y0: number;
  y1: number;
}

/**
 * A wall with holes. `axis` is the direction the wall runs along ('x' or 'z');
 * `t0..t1` is its thickness range on the other horizontal axis.
 */
export function wallSlabs(
  axis: 'x' | 'z', t0: number, t1: number, a0: number, a1: number, y0: number, y1: number,
  openings: WallOpening[] = [], tile = 4,
): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const piece = (p0: number, p1: number, q0: number, q1: number) => {
    if (p1 - p0 < 0.01 || q1 - q0 < 0.01) return;
    out.push(axis === 'z' ? slab(t0, t1, q0, q1, p0, p1, tile) : slab(p0, p1, q0, q1, t0, t1, tile));
  };
  const ops = openings
    .map((o) => ({ a0: Math.max(a0, o.a0), a1: Math.min(a1, o.a1), y0: Math.max(y0, o.y0), y1: Math.min(y1, o.y1) }))
    .filter((o) => o.a1 > o.a0 && o.y1 > o.y0)
    .sort((p, q) => p.a0 - q.a0);
  let a = a0;
  for (const o of ops) {
    piece(a, o.a0, y0, y1);
    piece(o.a0, o.a1, y0, o.y0);
    piece(o.a0, o.a1, o.y1, y1);
    a = Math.max(a, o.a1);
  }
  piece(a, a1, y0, y1);
  return out;
}
