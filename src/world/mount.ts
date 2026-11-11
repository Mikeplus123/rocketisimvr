/** The launch mount in the middle of the assembly area. */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { GeoBatch, box, cyl, lathe, xform } from '../parts/geo';
import { tileUV, worldMaterial } from './worldMaterials';

export function buildMount(): THREE.Group {
  const m = CONFIG.world.mount;
  const b = new GeoBatch();
  const s = m.size;
  const h = m.height;
  // table
  b.add('padConcrete', xform(box(s, h - 0.12, s), { y: (h - 0.12) / 2 }));
  b.add('beamDark', xform(box(s + 0.16, 0.12, s + 0.16), { y: h - 0.06 }));
  // hazard edge band on all four sides
  for (let i = 0; i < 4; i++) {
    b.add('hazard', tileUV(xform(box(s + 0.2, 0.34, 0.06), { y: h - 0.34, z: s / 2 + 0.04 }).rotateY((i * Math.PI) / 2), s / 0.7, 0.5));
  }
  // flame opening + deflector ring in the centre
  b.add('black', xform(cyl(1.5, 1.5, 0.02, 40), { y: h + 0.006 }));
  b.add('steel', lathe([[1.5, h], [1.64, h], [1.64, h + 0.07], [1.5, h + 0.07]], { segments: 40 }));
  // support ring where the rocket rests
  b.add('aluminum', lathe([[2.05, h], [2.2, h], [2.2, h + 0.05], [2.05, h + 0.05]], { segments: 48 }));
  // hold-down posts at the corners with service boxes
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const d = s / 2 - 0.75;
    const x = Math.sin(a) * d * Math.SQRT2;
    const z = Math.cos(a) * d * Math.SQRT2;
    b.add('craneYellow', xform(box(0.5, 0.9, 0.5), { x, y: h + 0.45, z }));
    b.add('beamDark', xform(box(0.62, 0.1, 0.62), { x, y: h + 0.95, z }));
    b.add('beacon', xform(cyl(0.09, 0.09, 0.14, 10), { x, y: h + 1.07, z }));
  }
  // steps on the +z side (towards the entrance)
  for (let i = 0; i < 4; i++) {
    b.add('grating', xform(box(2.2, 0.06, 0.34), { y: (h / 4) * (i + 1) - 0.03, z: s / 2 + 1.5 - i * 0.36 }));
  }
  // umbilical service box + cable trench cover
  b.add('crateGrey', xform(box(1.1, 1.3, 0.7), { x: s / 2 - 0.9, y: h + 0.65, z: -s / 2 + 0.7 }));
  b.add('led', xform(box(0.5, 0.06, 0.02), { x: s / 2 - 0.9, y: h + 1.05, z: -s / 2 + 1.06 }));
  const g = b.build(worldMaterial, true);
  g.position.set(m.x, 0, m.z);
  g.name = 'mount';
  return g;
}
