/** Hangar dressing: crates, carts, barrels, cabinets, cones, display hardware. */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { GeoBatch, box, cyl, xform } from '../parts/geo';
import { rng } from '../parts/textures';
import { createPartModel } from '../parts/partFactory';
import { boxAt, type BoxCollider } from './colliders';
import { worldMaterial } from './worldMaterials';

function crate(b: GeoBatch, mat: string, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0): void {
  b.add(mat, xform(box(w, h, d), { x, y: y + h / 2, z, ry }));
  // corner straps
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.add('beamDark', xform(box(0.07, h + 0.02, 0.07), { x: (sx * w) / 2, y: h / 2, z: (sz * d) / 2 }).rotateY(ry).translate(x, y, z));
    }
  }
  b.add('beamDark', xform(box(w + 0.04, 0.07, d + 0.04), { y: h - 0.035 }).rotateY(ry).translate(x, y, z));
  b.add('beamDark', xform(box(w + 0.04, 0.07, d + 0.04), { y: 0.035 }).rotateY(ry).translate(x, y, z));
}

function toolCart(b: GeoBatch, x: number, z: number, ry: number, mat: string): void {
  const add = (m: string, g: THREE.BufferGeometry) => b.add(m, g.rotateY(ry).translate(x, 0, z));
  add(mat, xform(box(1.1, 0.75, 0.6), { y: 0.6 }));
  add('beamDark', xform(box(1.16, 0.05, 0.66), { y: 1.0 }));
  for (let i = 0; i < 3; i++) add('aluminum', xform(box(0.9, 0.03, 0.02), { y: 0.42 + i * 0.22, z: 0.31 }));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) add('rubber', xform(cyl(0.09, 0.09, 0.06, 12), { rz: Math.PI / 2, x: sx * 0.45, y: 0.1, z: sz * 0.24 }));
  add('aluminum', xform(cyl(0.02, 0.02, 0.7, 8), { rz: Math.PI / 2, x: 0, y: 1.12, z: -0.34 }));
  add('red', xform(box(0.3, 0.14, 0.2), { x: 0.25, y: 1.1, z: 0.05 }));
  add('steel', xform(cyl(0.035, 0.035, 0.4, 8), { rz: Math.PI / 2, x: -0.2, y: 1.06, z: 0.1 }));
}

function cone(b: GeoBatch, x: number, z: number): void {
  b.add('cone', xform(new THREE.ConeGeometry(0.17, 0.62, 14), { x, y: 0.34, z }));
  b.add('cone', xform(box(0.42, 0.04, 0.42), { x, y: 0.02, z }));
  b.add('enamelSmooth', xform(cyl(0.085, 0.115, 0.1, 14, true), { x, y: 0.36, z }));
}

function cabinet(b: GeoBatch, x: number, z: number, ry: number): void {
  const add = (m: string, g: THREE.BufferGeometry) => b.add(m, g.rotateY(ry).translate(x, 0, z));
  add('crateGrey', xform(box(1.2, 2.2, 0.6), { y: 1.1 }));
  add('beamDark', xform(box(1.0, 1.9, 0.02), { y: 1.15, z: 0.31 }));
  add('led', xform(box(0.5, 0.05, 0.02), { y: 1.9, z: 0.33 }));
  add('yellow', xform(box(0.2, 0.2, 0.02), { x: -0.3, y: 1.5, z: 0.33 }));
  add('aluminum', xform(box(0.04, 0.3, 0.05), { x: 0.4, y: 1.1, z: 0.34 }));
}

export interface Props {
  group: THREE.Group;
  colliders: BoxCollider[];
}

export function buildProps(): Props {
  const group = new THREE.Group();
  group.name = 'props';
  const colliders: BoxCollider[] = [];
  const W = CONFIG.world.hangar.halfWidth;
  const b = new GeoBatch();
  const r = rng(1234);

  // crate stacks along the left wall
  const stacks: Array<[number, number]> = [[-26.4, 31.5], [-26.6, 22.5], [-22.6, 27.2], [-21.5, -10.5], [-26.4, -33], [-21, -40]];
  for (const [x, z] of stacks) {
    const w = 2 + r() * 1.4;
    const d = 1.8 + r() * 1.2;
    const h = 1.5 + r() * 0.9;
    const mats = ['crateWood', 'crateBlue', 'crateGrey'];
    const ry = (r() - 0.5) * 0.3;
    crate(b, mats[Math.floor(r() * 3)], x, 0, z, w, h, d, ry);
    const second = r() > 0.35;
    if (second) crate(b, mats[Math.floor(r() * 3)], x + (r() - 0.5) * 0.3, h, z, w * 0.8, h * 0.7, d * 0.8, ry + (r() - 0.5) * 0.4);
    colliders.push(boxAt(x, z, w + 0.3, d + 0.3, second ? h * 1.7 : h));
  }
  // long pipe rack
  for (let i = 0; i < 6; i++) b.add(i % 2 ? 'aluminum' : 'steel', xform(cyl(0.16, 0.16, 9, 12), { rx: Math.PI / 2, x: -27.6 + (i % 3) * 0.36, y: 0.6 + Math.floor(i / 3) * 0.34, z: -14 }));
  for (const z of [-17.5, -10.5]) b.add('craneYellow', xform(box(1.5, 1.3, 0.14), { x: -27.2, y: 0.65, z }));
  colliders.push(boxAt(-27.2, -14, 1.7, 9.2, 1.3));

  // barrels
  for (let i = 0; i < 7; i++) {
    const x = -24 + (i % 4) * 0.75;
    const z = 38 + Math.floor(i / 4) * 0.75;
    b.add(i % 3 === 0 ? 'yellow' : 'blue', xform(cyl(0.32, 0.32, 0.95, 16), { x, y: 0.475, z }));
    b.add('beamDark', xform(cyl(0.33, 0.33, 0.04, 16), { x, y: 0.65, z }));
    b.add('beamDark', xform(cyl(0.33, 0.33, 0.04, 16), { x, y: 0.3, z }));
  }
  colliders.push(boxAt(-22.9, 38.4, 3.2, 1.7, 0.95));

  // tool carts near the work area
  toolCart(b, 6.2, -9.5, 0.5, 'red');
  toolCart(b, -4.2, -6.2, -0.8, 'blue');
  toolCart(b, 5.2, 5.5, 1.9, 'red');
  colliders.push(boxAt(6.2, -9.5, 1.2, 1.0, 1.15), boxAt(-4.2, -6.2, 1.2, 1.0, 1.15), boxAt(5.2, 5.5, 1.0, 1.2, 1.15));

  // electrical cabinets by the right wall near the door
  for (let i = 0; i < 4; i++) cabinet(b, W - 0.9, 30 + i * 1.5, -Math.PI / 2);
  colliders.push(boxAt(W - 0.9, 32.2, 1.0, 6.2, 2.2));
  for (let i = 0; i < 3; i++) cabinet(b, -8 + i * 1.5, -CONFIG.world.hangar.halfLength + 0.9, 0);
  colliders.push(boxAt(-6.5, -CONFIG.world.hangar.halfLength + 0.9, 4.6, 1.0, 2.2));

  // safety cones around the mount and pads
  const m = CONFIG.world.mount;
  for (const [dx, dz] of [[-6, 6.2], [6, 6.2], [-6, -6.2], [6, -6.2]]) cone(b, m.x + dx, m.z + dz);
  cone(b, 9.6, 6.5);
  cone(b, 9.6, -37.5);

  // fire extinguishers on the columns
  for (let z = -42; z <= 42; z += 24) {
    for (const sx of [-1, 1]) {
      b.add('red', xform(cyl(0.11, 0.11, 0.5, 12), { x: sx * (W - 1.15), y: 1.25, z: z + 0.7 }));
      b.add('black', xform(cyl(0.035, 0.05, 0.12, 8), { x: sx * (W - 1.15), y: 1.56, z: z + 0.7 }));
      b.add('enamelSmooth', xform(box(0.04, 0.5, 0.4), { x: sx * (W - 1.0), y: 2.1, z: z + 0.7 }));
    }
  }
  // door-side warning beacons
  for (const sx of [-1, 1]) {
    b.add('beamDark', xform(box(0.3, 0.3, 0.3), { x: sx * (CONFIG.world.hangar.doorWidth / 2 - 0.1), y: 6, z: CONFIG.world.hangar.halfLength - 0.9 }));
    b.add('beacon', xform(cyl(0.16, 0.16, 0.26, 12), { x: sx * (CONFIG.world.hangar.doorWidth / 2 - 0.1), y: 6.28, z: CONFIG.world.hangar.halfLength - 0.9 }));
  }
  // cradles for the display tank
  for (const dz of [-3, 3]) {
    b.add('crateBlue', xform(box(4.4, 0.5, 0.5), { x: -19, y: 0.25, z: 6 + dz }));
    for (const sx of [-1, 1]) b.add('crateBlue', xform(box(0.5, 1.5, 0.5), { x: -19 + sx * 1.9, y: 0.75, z: 6 + dz }));
  }
  // engine stand
  b.add('crateBlue', xform(box(3, 0.24, 3), { x: -19, y: 0.12, z: 17 }));
  for (const [dx, dz] of [[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3], [1.3, 1.3]]) {
    b.add('crateBlue', xform(box(0.2, 3.3, 0.2), { x: -19 + dx, y: 1.65, z: 17 + dz }));
  }
  b.add('crateBlue', xform(box(3, 0.2, 3), { x: -19, y: 3.3, z: 17 }));
  colliders.push(boxAt(-19, 6, 4.8, 9.6, 4.3), boxAt(-19, 17, 3.3, 3.3, 3.4));
  group.add(b.build(worldMaterial, true));

  // showpiece hardware (not interactive): a hydrogen tank on cradles and an engine on a stand
  const tank = createPartModel('tank-hydro-l');
  tank.rotation.x = Math.PI / 2;
  tank.position.set(-19, 2.45, 6);
  group.add(tank);
  const engine = createPartModel('engine-frost');
  engine.position.set(-19, 1.75, 17);
  group.add(engine);
  return { group, colliders };
}
