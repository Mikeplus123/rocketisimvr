/** Shared building blocks so every part speaks the same design language. */
import type * as THREE from 'three';
import { GeoBatch, box, cyl, lathe, xform } from '../geo';
import { decalAspect } from '../materials';
import type { PartDef } from '../types';

export interface BuiltPart {
  main: GeoBatch;
  /** Optional skirt shown when something is attached under an engine. */
  shroud?: GeoBatch;
}

export type PartBuilder = (def: PartDef) => BuiltPart;

/** Lathe segment count for a given radius. */
export function segs(r: number): number {
  return r > 1.6 ? 56 : r > 0.9 ? 44 : 32;
}

/** Machined aluminium flange ring around radius r, centred on y. */
export function flange(b: GeoBatch, r: number, y: number, h = 0.07, out = 0.035, mat = 'aluminum'): void {
  b.add(mat, lathe([[r - 0.01, y - h / 2], [r + out, y - h / 2], [r + out, y + h / 2], [r - 0.01, y + h / 2]], { segments: segs(r) }));
}

/** Ring of hex bolt heads pointing outwards. */
export function bolts(b: GeoBatch, r: number, y: number, count: number, size = 0.022, mat = 'steel'): void {
  b.around(mat, count, () => xform(cyl(size, size, 0.035, 6), { rx: Math.PI / 2, z: r, y }));
}

/** Bolt count that keeps spacing roughly constant for any radius. */
export function boltCount(r: number, spacing = 0.2): number {
  return Math.max(8, Math.round((2 * Math.PI * r) / spacing));
}

/** Shallow recessed end dish closing the top (up = true) or bottom of a tube. */
export function endCap(b: GeoBatch, r: number, y: number, up: boolean, mat = 'aluminum', depth = 0.1): void {
  const rr = r - 0.02;
  const profile: Array<[number, number]> = up
    ? [[rr, y], [rr * 0.55, y - depth * 0.8], [0, y - depth]]
    : [[0, y + depth], [rr * 0.55, y + depth * 0.8], [rr, y]];
  b.add(mat, lathe(profile, { segments: segs(r), sharp: 1.2 }));
}

/** Vertical stiffening ribs around a skirt. */
export function stringers(b: GeoBatch, r: number, y0: number, y1: number, mat = 'aluminum', spacing = 0.17): void {
  const count = Math.round((2 * Math.PI * r) / spacing);
  const h = y1 - y0;
  b.around(mat, count, () => xform(box(0.04, h, 0.035), { z: r + 0.012, y: (y0 + y1) / 2 }));
}

/** Thin painted band around the body. */
export function band(b: GeoBatch, r: number, y: number, h: number, mat = 'black'): void {
  b.add(mat, lathe([[r + 0.004, y - h / 2], [r + 0.004, y + h / 2]], { segments: segs(r) }));
}

/** Stencil label; height in metres. */
export function label(
  b: GeoBatch, text: string, r: number, y: number, angle: number, heightM: number,
  color = '#16181c', boxed = false,
): void {
  b.decal(text, r, y, angle, heightM, decalAspect(text, color, boxed), color, boxed);
}

/** Plain cylindrical skirt that hides an engine inside a stack (auto-interstage). */
export function engineShroud(def: PartDef): GeoBatch {
  const b = new GeoBatch();
  const r = def.radius;
  const y0 = -def.height / 2;
  const y1 = def.height / 2 - 0.08;
  b.add('carbon', lathe([[r, y0], [r, y1]], { segments: segs(r), uvScale: 1.2 }));
  flange(b, r, y0 + 0.04);
  flange(b, r, y1 - 0.04);
  bolts(b, r + 0.035, y0 + 0.04, boltCount(r));
  return b;
}

export type Geo = THREE.BufferGeometry;
