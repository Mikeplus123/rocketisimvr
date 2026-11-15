/**
 * NASA 3D Resources models (GLB) with procedural stand-ins: the stand-in shows at once and is
 * swapped for the real model if its file exists (public/models, see docs/ASSETS_TODO.md).
 * Every loaded model goes through prepareModel (core/axes.ts). Units: metres, Y up.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MODELS, prepareModel } from '../core/axes';

const GREY = 0xc9ccd2;
const GOLD = 0xc9a23a;
const BLUE = 0x1a2f66;
const WHITE = 0xf0f0ee;
const DARK = 0x30343a;

type Part = [THREE.BufferGeometry, number, number, number, number, [number, number, number]?];

function build(parts: Part[]): THREE.Mesh {
  const col = new THREE.Color();
  const geos = parts.map(([g, x, y, z, c, rot]) => {
    const geo = g.index ? g.toNonIndexed() : g;
    if (rot) geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])));
    geo.translate(x, y, z);
    col.set(c);
    const n = geo.getAttribute('position').count;
    const a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([col.r, col.g, col.b], i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return geo;
  });
  return new THREE.Mesh(mergeGeometries(geos, false), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide }));
}

const cyl = (r: number, h: number): THREE.BufferGeometry => new THREE.CylinderGeometry(r, r, h, 16);
const box = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d);
const H = Math.PI / 2;

/** Simple recognisable shapes, real size in metres (one draw call each). */
export function standIn(key: string): THREE.Group {
  const g = new THREE.Group();
  if (key === 'iss') {
    const parts: Part[] = [[box(94, 1.6, 1.6), 0, 0, 0, GREY]];
    for (const sx of [-1, 1]) for (const k of [0, 1]) for (const sy of [-1, 1]) parts.push([box(11.5, 34, 0.1), sx * (28 + k * 15), sy * 19, 0, GOLD]);
    for (let i = 0; i < 5; i++) parts.push([cyl(2.1, 9), 0, -1, -18 + i * 10, WHITE, [H, 0, 0]]);
    parts.push([box(3, 0.1, 14), -10, 2, 6, WHITE], [box(3, 0.1, 14), 10, 2, 6, WHITE]);
    g.add(build(parts));
  } else if (key === 'hubble') {
    g.add(build([
      [cyl(2.1, 13.2), 0, 0, 0, GREY],
      [cyl(2.15, 3.5), 0, -4.2, 0, GOLD],
      [box(2.6, 7.1, 0.08), -3.6, 0.5, 0, BLUE],
      [box(2.6, 7.1, 0.08), 3.6, 0.5, 0, BLUE],
      [cyl(2.2, 0.3), 0, 6.7, 0, DARK],
    ]));
  } else if (key === 'orion') {
    g.add(build([
      [new THREE.CylinderGeometry(1.0, 2.5, 3.3, 24), 0, 2.4, 0, GREY],
      [cyl(2.5, 4), 0, -1.2, 0, WHITE],
      [new THREE.CylinderGeometry(1.2, 0.5, 1.2, 16), 0, -3.6, 0, DARK],
      [box(7, 0.06, 1.9), -6, -1.5, 0, BLUE],
      [box(7, 0.06, 1.9), 6, -1.5, 0, BLUE],
      [box(1.9, 0.06, 7), 0, -1.5, -6, BLUE],
      [box(1.9, 0.06, 7), 0, -1.5, 6, BLUE],
    ]));
  } else {
    g.add(build([
      [box(2.4, 3, 2.4), 0, 0, 0, GOLD],
      [box(9.5, 0.08, 2.6), 6.2, 0.4, 0, BLUE],
      [cyl(0.6, 1.4), 0, -2.1, 0, GREY],
    ]));
  }
  return g;
}

const loader = new GLTFLoader();

/**
 * A group holding the stand-in now and the NASA model once (if) it loads.
 * `onSwap` fires when the real model arrived.
 */
export function nasaModel(key: string, base = './', onSwap: () => void = () => {}): THREE.Group {
  const holder = standIn(key);
  const cfg = MODELS[key];
  if (!cfg || typeof document === 'undefined') return holder;
  loader.load(
    base + cfg.file,
    (gltf) => {
      const real = prepareModel(gltf, cfg);
      for (const c of [...holder.children]) holder.remove(c);
      holder.add(real);
      onSwap();
    },
    undefined,
    () => {
      /* file not there: keep the stand-in (docs/ASSETS_TODO.md) */
    },
  );
  return holder;
}
