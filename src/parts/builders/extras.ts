/**
 * Mission equipment (power, communications, science, supplies). Side-mounted parts
 * are built outwards along +z from a base plate at z = 0, like the RCS block.
 */
import { GeoBatch, box, cyl, lathe, xform } from '../geo';
import type { PartDef } from '../types';
import { band, boltCount, bolts, endCap, flange, segs, type BuiltPart } from './common';

function base(b: GeoBatch, w: number, h: number): void {
  b.add('aluminum', xform(box(w, h, 0.03), { z: 0.015 }));
}

export function solarPanel(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const h = def.height;
  base(b, 0.3, 0.4);
  b.add('darkMetal', xform(cyl(0.03, 0.03, 0.3, 8), { rx: Math.PI / 2, z: 0.17 }));
  b.add('solar', xform(box(0.025, h, 1.5), { z: 1.07 }));
  for (const sy of [-1, 1]) b.add('aluminum', xform(box(0.04, 0.03, 1.52), { z: 1.07, y: (sy * h) / 2 }));
  b.add('aluminum', xform(box(0.04, h, 0.03), { z: 1.83 }));
  b.add('aluminum', xform(box(0.04, h, 0.03), { z: 0.32 }));
  return { main: b };
}

export function battery(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const h = def.height;
  base(b, 0.44, h);
  b.add('black', xform(box(0.38, h * 0.9, 0.24), { z: 0.15 }));
  b.add('yellow', xform(box(0.39, h * 0.16, 0.25), { z: 0.15, y: h * 0.22 }));
  b.add('led', xform(box(0.2, 0.03, 0.01), { z: 0.275, y: -h * 0.2 }));
  b.add('copper', xform(cyl(0.025, 0.025, 0.05, 8), { y: h * 0.47, z: 0.1, x: 0.1 }));
  b.add('copper', xform(cyl(0.025, 0.025, 0.05, 8), { y: h * 0.47, z: 0.1, x: -0.1 }));
  return { main: b };
}

export function antennaSmall(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const h = def.height;
  base(b, 0.2, 0.2);
  b.add('darkMetal', xform(cyl(0.02, 0.02, 0.2, 8), { rx: Math.PI / 2, z: 0.11 }));
  b.add('aluminum', xform(cyl(0.012, 0.016, h, 8), { z: 0.2, y: h / 2 - 0.1 }));
  b.add('enamelSmooth', xform(cyl(0.11, 0.03, 0.08, 16), { z: 0.2, y: h - 0.14 }));
  b.add('red', xform(cyl(0.015, 0.015, 0.03, 8), { z: 0.2, y: h - 0.08 }));
  return { main: b };
}

export function dishBig(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const r = def.height / 2;
  base(b, 0.4, 0.4);
  b.add('darkMetal', xform(cyl(0.04, 0.05, 0.5, 10), { rx: Math.PI / 2, z: 0.27 }));
  // parabolic dish opening outwards (+z)
  const dish = lathe([[0.04, 0], [r * 0.5, 0.06], [r * 0.85, 0.2], [r, 0.3]], { segments: 32, sharp: 0.5 });
  dish.rotateX(Math.PI / 2);
  b.add('enamelSmooth', xform(dish, { z: 0.5 }));
  b.add('aluminum', xform(cyl(0.012, 0.012, 0.8, 6), { rx: Math.PI / 2, z: 0.9 }));
  b.add('gold', xform(cyl(0.06, 0.06, 0.1, 12), { rx: Math.PI / 2, z: 1.3 }));
  return { main: b };
}

export function magnetometer(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const len = def.height;
  base(b, 0.16, 0.16);
  b.add('aluminum', xform(cyl(0.015, 0.02, len, 8), { rx: Math.PI / 2, z: len / 2 }));
  b.add('gold', xform(box(0.12, 0.12, 0.18), { z: len + 0.05 }));
  b.add('copper', xform(cyl(0.065, 0.065, 0.04, 12), { rx: Math.PI / 2, z: len - 0.1 }));
  return { main: b };
}

export function earthCamera(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const h = def.height;
  base(b, 0.36, h);
  b.add('enamelSmooth', xform(box(0.3, h * 0.85, 0.3), { z: 0.17 }));
  b.add('black', xform(cyl(0.1, 0.12, 0.2, 20), { rx: Math.PI / 2, z: 0.4 }));
  b.add('blue', xform(cyl(0.085, 0.085, 0.02, 20), { rx: Math.PI / 2, z: 0.5 }));
  b.add('led', xform(box(0.05, 0.02, 0.01), { z: 0.325, y: h * 0.32, x: 0.09 }));
  return { main: b };
}

export function radDetector(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const h = def.height;
  base(b, 0.3, h);
  b.add('gold', xform(box(0.24, h * 0.8, 0.14), { z: 0.09 }));
  b.add('black', xform(cyl(0.06, 0.06, 0.03, 16), { rx: Math.PI / 2, z: 0.17 }));
  b.add('red', xform(box(0.06, 0.02, 0.01), { z: 0.165, y: -h * 0.28 }));
  return { main: b };
}

/** Stackable ring full of food, water and oxygen. */
export function supplyRing(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const r = def.radius;
  const y0 = -def.height / 2;
  const y1 = def.height / 2;
  b.add('enamelSmooth', lathe([[r, y0 + 0.07], [r, y1 - 0.07]], { segments: segs(r) }));
  flange(b, r, y0 + 0.035);
  flange(b, r, y1 - 0.035);
  bolts(b, r + 0.035, y0 + 0.035, boltCount(r));
  band(b, r, 0, def.height * 0.28, 'blue');
  b.around('aluminum', 6, () => xform(box(0.5, def.height * 0.5, 0.05), { z: r + 0.02 }), 0.3);
  endCap(b, r, y1, true);
  endCap(b, r, y0, false);
  return { main: b };
}
