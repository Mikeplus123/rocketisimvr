/**
 * Crew module shells: clean, modern, white / light-grey curved panels with dark
 * windows (inspired by current crew capsules and station modules, not copies).
 */
import { GeoBatch, box, cyl, lathe, xform } from '../geo';
import type { PartDef } from '../types';
import { band, boltCount, bolts, endCap, flange, segs, type BuiltPart } from './common';

/** Gumdrop capsule: heat shield, conical cabin, docking collar, a ring of windows. */
function capsuleShell(def: PartDef, windows: number): BuiltPart {
  const b = new GeoBatch();
  const r = def.radius;
  const y0 = -def.height / 2;
  const y1 = def.height / 2;
  const seg = segs(r);
  const top = r * 0.42;
  b.add('darkMetal', lathe([[0, y0], [r * 0.7, y0 + 0.04], [r * 0.97, y0 + 0.14], [r, y0 + 0.3]], { segments: seg, sharp: 1 }));
  b.add('enamelSmooth', lathe([[r, y0 + 0.3], [r * 0.98, y0 + 0.5], [top, y1 - 0.4]], { segments: seg, sharp: 1 }));
  b.add('aluminum', lathe([[top, y1 - 0.4], [top, y1 - 0.12], [top * 0.8, y1 - 0.06], [top * 0.8, y1], [0, y1]], { segments: seg, sharp: 2 }));
  band(b, r * 0.985, y0 + 0.42, 0.06, 'blue');
  // windows on the cone
  const coneH = y1 - 0.4 - (y0 + 0.5);
  const slope = Math.atan2(r * 0.98 - top, coneH);
  const wy = y0 + 0.5 + coneH * 0.55;
  const wr = r * 0.98 - (r * 0.98 - top) * 0.55;
  b.around('black', windows, () => xform(box(0.42, 0.5, 0.03), { z: wr + 0.012, y: wy, rx: -slope }), Math.PI / windows);
  b.around('aluminum', windows, () => xform(box(0.5, 0.58, 0.02), { z: wr + 0.002, y: wy, rx: -slope }), Math.PI / windows);
  // thruster pods low on the hull
  b.around('darkMetal', 4, () => xform(box(0.3, 0.22, 0.12), { z: r * 0.97, y: y0 + 0.75 }), Math.PI / 4);
  flange(b, r, y0 + 0.3, 0.05, 0.02);
  return { main: b };
}

export const capsule2 = (def: PartDef): BuiltPart => capsuleShell(def, 4);
export const capsule4 = (def: PartDef): BuiltPart => capsuleShell(def, 6);

/** Common cylinder module: white hull, flanges, grey belly bands, portholes, handrails. */
function hull(def: PartDef, portholes: number, accent: string): GeoBatch {
  const b = new GeoBatch();
  const r = def.radius;
  const y0 = -def.height / 2;
  const y1 = def.height / 2;
  b.add('enamelSmooth', lathe([[r, y0 + 0.07], [r, y1 - 0.07]], { segments: segs(r) }));
  flange(b, r, y0 + 0.035);
  flange(b, r, y1 - 0.035);
  bolts(b, r + 0.035, y0 + 0.035, boltCount(r));
  bolts(b, r + 0.035, y1 - 0.035, boltCount(r));
  band(b, r, y0 + 0.22, 0.08, accent);
  band(b, r, y1 - 0.22, 0.05, 'aluminum');
  if (portholes) {
    b.around('aluminum', portholes, () => xform(cyl(0.2, 0.2, 0.04, 20), { rx: Math.PI / 2, z: r + 0.01 }), 0.4);
    b.around('black', portholes, () => xform(cyl(0.15, 0.15, 0.05, 20), { rx: Math.PI / 2, z: r + 0.012 }), 0.4);
  }
  // handrails
  b.around('yellow', 4, () => xform(cyl(0.02, 0.02, def.height * 0.5, 8), { z: r + 0.07 }), 0.4 + Math.PI / 4);
  endCap(b, r, y1, true);
  endCap(b, r, y0, false);
  return b;
}

export function commandDeck(def: PartDef): BuiltPart {
  const b = hull(def, 0, 'blue');
  const r = def.radius;
  // wide wrap-around window band on the front
  for (let i = -2; i <= 2; i++) {
    const a = i * 0.36;
    b.add('black', xform(box(0.42, def.height * 0.34, 0.03), { x: Math.sin(a) * (r + 0.012), z: Math.cos(a) * (r + 0.012), ry: a, y: def.height * 0.1 }));
    b.add('aluminum', xform(box(0.48, def.height * 0.4, 0.02), { x: Math.sin(a) * (r + 0.002), z: Math.cos(a) * (r + 0.002), ry: a, y: def.height * 0.1 }));
  }
  return { main: b };
}

export function habitat(def: PartDef): BuiltPart {
  const b = hull(def, 4, 'aluminum');
  const r = def.radius;
  // soft storage blisters between the portholes
  b.around('aluminum', 4, () => xform(box(0.9, def.height * 0.55, 0.08), { z: r + 0.02 }), 0.4 + Math.PI / 4);
  return { main: b };
}

export function cupola(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const r = def.radius;
  const y0 = -def.height / 2;
  const y1 = def.height / 2;
  const seg = segs(r);
  b.add('enamelSmooth', lathe([[r, y0 + 0.07], [r, y0 + def.height * 0.35], [r * 0.6, y1 - 0.08], [r * 0.6, y1]], { segments: seg, sharp: 1 }));
  flange(b, r, y0 + 0.035);
  flange(b, r * 0.6, y1 - 0.035);
  bolts(b, r + 0.035, y0 + 0.035, boltCount(r));
  const slope = Math.atan2(r * 0.4, def.height * 0.65 - 0.08);
  const wy = y0 + def.height * 0.35 + (def.height * 0.65 - 0.08) * 0.5;
  // six big trapezoid windows in the sloped roof
  b.around('black', 6, () => xform(box(0.62, def.height * 0.5, 0.03), { z: r * 0.8 + 0.02, y: wy, rx: -slope }));
  b.around('aluminum', 6, () => xform(box(0.7, def.height * 0.56, 0.02), { z: r * 0.8 + 0.008, y: wy, rx: -slope }));
  endCap(b, r * 0.6, y1, true);
  endCap(b, r, y0, false);
  return { main: b };
}

export function airlock(def: PartDef): BuiltPart {
  const b = hull(def, 1, 'yellow');
  const r = def.radius;
  // the outer hatch
  b.add('aluminum', xform(cyl(0.6, 0.6, 0.08, 28), { rx: Math.PI / 2, x: r + 0.03, ry: Math.PI / 2 }));
  b.add('darkMetal', xform(cyl(0.5, 0.5, 0.1, 28), { rx: Math.PI / 2, x: r + 0.035, ry: Math.PI / 2 }));
  b.add('yellow', xform(box(0.04, 0.5, 0.04), { x: r + 0.11, z: 0.2 }));
  b.add('red', xform(box(0.06, 0.06, 0.2), { x: r + 0.1, y: 0.3 }));
  return { main: b };
}

export function scienceLab(def: PartDef): BuiltPart {
  const b = hull(def, 2, 'blue');
  const r = def.radius;
  b.add('gold', xform(box(0.5, 0.5, 0.3), { x: -(r + 0.14), y: 0.2 }));
  b.add('aluminum', xform(cyl(0.02, 0.02, 0.6, 8), { x: -(r + 0.2), y: 0.75 }));
  b.add('black', xform(cyl(0.09, 0.09, 0.12, 14), { rz: Math.PI / 2, x: -(r + 0.3), y: 0.2 }));
  return { main: b };
}
