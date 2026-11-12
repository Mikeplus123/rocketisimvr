/**
 * Model kit helpers (docs/STYLE.md): bevelled boxes, trim-sheet mapping and a
 * small builder that merges a model into a few meshes with library materials.
 */
import * as THREE from 'three';
import { GeoBatch, bevelBox, cyl, rawBox, xform, type Xf } from '../parts/geo';
import { LIB, TILE, TRIM, type TrimStrip } from '../world/materials';
import { paintAspect, worldMaterial } from '../world/worldMaterials';

export type Rot = Pick<Xf, 'rx' | 'ry' | 'rz'>;

/** Library material by key; falls back to the world / part keys and decals. */
export function kitMaterial(key: string): THREE.Material {
  return (LIB() as Record<string, THREE.Material>)[key] ?? worldMaterial(key);
}

/** Maps a (bevelled) box onto one strip of the trim sheet: U runs along the box in metres, V across the strip. */
export function trimBox(w: number, h: number, d: number, strip: TrimStrip, bevel?: number): THREE.BufferGeometry {
  const g = bevelBox(w, h, d, bevel);
  const [v0, v1] = TRIM[strip];
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    let u: number;
    let v: number;
    if (ax >= ay && ax >= az) {
      u = pos.getZ(i);
      v = pos.getY(i) / h + 0.5;
    } else if (az >= ay) {
      u = pos.getX(i);
      v = pos.getY(i) / h + 0.5;
    } else {
      u = pos.getX(i);
      v = pos.getZ(i) / d + 0.5;
    }
    // +0.25 m: the middle of the box lands in the middle of a 0.5 m panel cell
    uv.setXY(i, (u + 0.25) / TILE.trim, v0 + (v1 - v0) * Math.min(1, Math.max(0, v)));
  }
  return g;
}

/** Collects the pieces of one model. Positions are the piece centres. */
export class Kit {
  readonly g = new GeoBatch();

  /** Bevelled box. */
  b(mat: string, w: number, h: number, d: number, x = 0, y = 0, z = 0, r: Rot = {}): this {
    this.g.add(mat, bevelBox(w, h, d), { x, y, z, ...r });
    return this;
  }

  /** Sharp box (thin plates, lattice). */
  raw(mat: string, w: number, h: number, d: number, x = 0, y = 0, z = 0, r: Rot = {}): this {
    this.g.add(mat, rawBox(w, h, d), { x, y, z, ...r });
    return this;
  }

  /** Bevelled box mapped onto a trim-sheet strip (use the trim / trimGray / trimGraphite materials). */
  t(mat: string, strip: TrimStrip, w: number, h: number, d: number, x = 0, y = 0, z = 0, r: Rot = {}): this {
    this.g.add(mat, trimBox(w, h, d, strip), { x, y, z, ...r });
    return this;
  }

  /** Cylinder along Y (rotate with r). */
  c(mat: string, rTop: number, rBot: number, h: number, x = 0, y = 0, z = 0, r: Rot = {}, seg = 16): this {
    this.g.add(mat, cyl(rTop, rBot, h, seg), { x, y, z, ...r });
    return this;
  }

  add(mat: string, geo: THREE.BufferGeometry, t?: Xf): this {
    this.g.add(mat, geo, t);
    return this;
  }

  /** Painted stencil text on a vertical surface; faces +Z before `ry`. */
  text(text: string, heightM: number, x: number, y: number, z: number, ry = 0, color = '#2f3338'): this {
    const a = paintAspect(text, color);
    this.g.add(`paint:${text}|${color}`, new THREE.PlaneGeometry(heightM * a, heightM), { x, y, z, ry });
    return this;
  }

  /** Lattice mast with a square footprint `w`, from y0 to y1 (sharp members: they are thin). */
  lattice(mat: string, x: number, z: number, w: number, y0: number, y1: number, step: number, leg = 0.3): this {
    const hw = w / 2;
    const m = leg * 0.5;
    for (const [dx, dz] of [[-hw, -hw], [hw, -hw], [-hw, hw], [hw, hw]]) this.raw(mat, leg, y1 - y0, leg, x + dx, (y0 + y1) / 2, z + dz);
    let flip = 1;
    for (let y = y0 + step; y <= y1 + 0.01; y += step) {
      this.raw(mat, w, m, m, x, y, z - hw).raw(mat, w, m, m, x, y, z + hw).raw(mat, m, m, w, x - hw, y, z).raw(mat, m, m, w, x + hw, y, z);
      const len = Math.hypot(w, step);
      const a = Math.atan2(w, step);
      for (const dz of [-hw, hw]) this.raw(mat, m * 0.7, len, m * 0.7, x, y - step / 2, z + dz, { rz: flip * a });
      for (const dx of [-hw, hw]) this.raw(mat, m * 0.7, len, m * 0.7, x + dx, y - step / 2, z, { rx: flip * a });
      flip = -flip;
    }
    return this;
  }

  /** Handrail along X: posts, top rail, mid rail (1.1 m high). */
  rail(len: number, x: number, y: number, z: number, ry = 0, mat = 'safetyYellow'): this {
    const k = new GeoBatch();
    const n = Math.max(2, Math.round(len / 1.5) + 1);
    for (let i = 0; i < n; i++) k.add(mat, cyl(0.022, 0.022, 1.1, 8), { x: -len / 2 + (i / (n - 1)) * len, y: 0.55 });
    k.add(mat, cyl(0.025, 0.025, len, 8), { y: 1.1, rz: Math.PI / 2 });
    k.add(mat, cyl(0.018, 0.018, len, 8), { y: 0.58, rz: Math.PI / 2 });
    for (const [key, geo] of k.merged()) this.g.add(key, xform(geo, { x, y, z, ry }));
    return this;
  }

  done(name = ''): THREE.Group {
    const group = this.g.build(kitMaterial, true);
    group.name = name;
    return group;
  }
}

/** Moves a kit model built elsewhere. */
export function at<T extends THREE.Object3D>(o: T, x: number, y: number, z: number, ry = 0): T {
  o.position.set(x, y, z);
  o.rotation.y = ry;
  return o;
}
