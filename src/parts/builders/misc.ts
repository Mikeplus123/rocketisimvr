/** Control surfaces, nose cones, fairing, satellite and flight computers. */
import * as THREE from 'three';
import { GeoBatch, box, cyl, lathe, ogiveProfile, xform, type Profile } from '../geo';
import type { PartDef } from '../types';
import { band, boltCount, bolts, endCap, flange, label, segs, type BuiltPart } from './common';

/** Extrudes a 2D outline given in (outward z, up y) into a slab of thickness t along x. */
function slab(points: Array<[number, number]>, t: number, bevel = 0.012): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: t - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, steps: 1,
  });
  g.translate(0, 0, -(t - bevel * 2) / 2);
  g.rotateY(-Math.PI / 2);
  return g;
}

export function fin(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const h = def.height;
  const span = 1.25;
  const top = h / 2;
  const bot = -h / 2;
  // swept trapezoid: root on the body (z = 0), tip outboard
  const outline: Array<[number, number]> = [[0, bot], [span, bot - 0.02 + 0.12], [span, bot + 0.92], [0, top]];
  b.add('enamelSmooth', slab(outline, 0.07));
  // dark leading edge
  const le: Array<[number, number]> = [[0.02, top - 0.16], [span - 0.02, bot + 0.8], [span + 0.004, bot + 0.925], [0.0, top + 0.008]];
  b.add('black', slab(le, 0.078, 0.008));
  // root fairing + bolts
  b.add('aluminum', xform(box(0.16, h * 1.02, 0.06), { z: 0.02 }));
  for (let i = 0; i < 6; i++) {
    const y = bot + 0.15 + (i * (h - 0.3)) / 5;
    for (const x of [-0.06, 0.06]) b.add('steel', xform(cyl(0.014, 0.014, 0.02, 6), { rx: Math.PI / 2, x, y, z: 0.055 }));
  }
  return { main: b };
}

export function rcs(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const h = def.height;
  b.add('aluminum', xform(box(0.3, h, 0.03), { z: 0.01 }));
  b.add('enamelSmooth', xform(box(0.22, h * 0.7, 0.16), { z: 0.1 }));
  const noz = () => cyl(0.02, 0.05, 0.1, 12, true);
  b.add('darkMetal', xform(noz(), { y: h * 0.35 + 0.045, z: 0.11, rx: Math.PI }));
  b.add('darkMetal', xform(noz(), { y: -h * 0.35 - 0.045, z: 0.11 }));
  b.add('darkMetal', xform(noz(), { x: 0.155, z: 0.11, rz: Math.PI / 2 }));
  b.add('darkMetal', xform(noz(), { x: -0.155, z: 0.11, rz: -Math.PI / 2 }));
  b.add('darkMetal', xform(noz(), { z: 0.225, rx: -Math.PI / 2 }));
  b.add('red', xform(box(0.1, 0.03, 0.01), { z: 0.182, y: h * 0.2 }));
  return { main: b };
}

function nose(def: PartDef, codeText: string): BuiltPart {
  const b = new GeoBatch();
  const r = def.radius;
  const y0 = -def.height / 2;
  const seg = segs(r);
  const baseH = 0.12 + r * 0.08;
  const og = ogiveProfile(r, y0 + baseH, def.height - baseH, 18, 0.6, r * 0.04);
  const cut = 15; // top of the ogive is a dark heat-resistant cap
  const body: Profile = [[r, y0], ...og.slice(0, cut + 1)];
  b.add('enamelSmooth', lathe(body, { segments: seg, sharp: 2 }));
  const tip: Profile = [...og.slice(cut), [0, y0 + def.height]];
  b.add('darkMetal', lathe(tip, { segments: seg, sharp: 2 }));
  flange(b, r, y0 + 0.035);
  bolts(b, r + 0.035, y0 + 0.035, boltCount(r));
  band(b, r, y0 + baseH * 0.75, baseH * 0.3, 'black');
  endCap(b, r, y0, false);
  label(b, codeText, r, y0 + baseH + 0.2 + r * 0.1, 0.3, 0.07 + r * 0.06);
  return { main: b };
}

/** Crew capsule: blunt cone, dark heat shield, four trapezoid windows, docking ring. */
export function capsule(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const r = def.radius;
  const h = def.height;
  const y0 = -h / 2;
  const seg = segs(r);
  const shield = 0.22;
  const topR = r * 0.36;
  const body: Profile = [[r, y0 + shield], [r * 0.98, y0 + shield + 0.12], [topR, y0 + h - 0.38], [topR * 0.9, y0 + h - 0.3]];
  b.add('enamelSmooth', lathe(body, { segments: seg, sharp: 0.3 }));
  b.add('darkMetal', lathe([[r * 0.97, y0], [r, y0 + 0.05], [r, y0 + shield]], { segments: seg, sharp: 2 }));
  endCap(b, r * 0.97, y0, false);
  // docking ring + tunnel on top
  b.add('aluminum', lathe([[topR * 0.9, y0 + h - 0.3], [topR * 0.7, y0 + h - 0.12], [topR * 0.7, y0 + h]], { segments: seg, sharp: 2 }));
  b.add('darkMetal', xform(cyl(topR * 0.55, topR * 0.55, 0.04, seg), { y: y0 + h - 0.01 }));
  // windows: dark trapezoids on the cone (front + sides)
  const slope = Math.atan2(r - topR, h - shield - 0.38);
  const wy = y0 + shield + 1.45;
  const wr = r - ((wy - y0 - shield) / (h - shield - 0.38)) * (r - topR);
  for (const a of [-0.5, 0, 0.5]) {
    const g = new THREE.CylinderGeometry(wr * 0.74 + 0.03, wr + 0.03, 0.55, 3, 1, true, -0.17, 0.34);
    b.add('black', xform(g, { y: wy, ry: Math.PI / 2 + a }));
  }
  void slope;
  flange(b, r, y0 + 0.035);
  band(b, r * 0.985, y0 + shield + 0.3, 0.08, 'black');
  label(b, 'LAST LIGHT', r * 0.9, y0 + shield + 0.62, 0.22, 0.6);
  return { main: b };
}

export const noseS = (def: PartDef) => nose(def, 'NC-S');
export const noseM = (def: PartDef) => nose(def, 'NC-M');

export function fairing(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const r = def.radius;
  const y0 = -def.height / 2;
  const seg = segs(r);
  const cylH = def.height * 0.48;
  const og = ogiveProfile(r, y0 + cylH, def.height - cylH, 18, 0.56, r * 0.05);
  const body: Profile = [[r, y0], ...og, [0, y0 + def.height]];
  b.add('enamelSmooth', lathe(body, { segments: seg, sharp: 2 }));
  // split seam on both sides (the two halves separate in flight)
  const seam: Profile = body.slice(0, -1).map(([rr, y]) => [rr + 0.006, y] as [number, number]);
  for (const a of [Math.PI / 2, -Math.PI / 2]) {
    b.add('darkMetal', lathe(seam, { segments: 1, arc: 0.03 / r * 1.6, arcStart: a - (0.03 / r) * 0.8, sharp: 2 }));
  }
  flange(b, r, y0 + 0.035);
  bolts(b, r + 0.035, y0 + 0.035, boltCount(r));
  band(b, r, y0 + 0.5, 0.26, 'blue');
  band(b, r, y0 + 0.24, 0.05, 'black');
  band(b, r, y0 + cylH - 0.06, 0.04, 'black');
  // latches along the seam
  for (let i = 0; i < 4; i++) {
    for (const a of [Math.PI / 2, -Math.PI / 2]) {
      b.add('aluminum', xform(box(0.2, 0.09, 0.03), { z: r + 0.012, y: y0 + 0.9 + i * 0.45 }).rotateY(a));
    }
  }
  label(b, 'PAYLOAD', r, y0 + cylH * 0.62, 0, 0.3);
  label(b, 'PF-M  2.5 m', r, y0 + cylH * 0.62 - 0.26, 0, 0.1);
  label(b, 'PAYLOAD', r, y0 + cylH * 0.62, Math.PI, 0.3);
  // base ring (hollow inside for the payload)
  b.add('darkMetal', lathe([[r * 0.5, y0 + 0.1], [r - 0.02, y0]], { segments: seg }));
  b.add('darkMetal', lathe([[0, y0 + 0.1], [r * 0.5, y0 + 0.1]], { segments: seg }));
  return { main: b };
}

export function satellite(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const y0 = -def.height / 2;
  // launch adapter ring
  b.add('aluminum', lathe([[0.56, y0], [0.56, y0 + 0.05], [0.36, y0 + 0.2], [0.36, y0 + 0.24]], { segments: 28, sharp: 0.4 }));
  bolts(b, 0.57, y0 + 0.025, 16, 0.014);
  // gold foil bus
  const busH = 0.72;
  const busY = y0 + 0.24 + busH / 2;
  b.add('gold', xform(box(0.66, busH, 0.66), { y: busY }));
  b.add('darkMetal', xform(box(0.68, 0.03, 0.68), { y: busY + busH / 2 }));
  b.add('darkMetal', xform(box(0.68, 0.03, 0.68), { y: busY - busH / 2 }));
  // instrument window + star tracker
  b.add('black', xform(cyl(0.09, 0.09, 0.05, 16), { rx: Math.PI / 2, z: 0.34, y: busY + 0.12 }));
  b.add('led', xform(cyl(0.03, 0.03, 0.055, 12), { rx: Math.PI / 2, z: 0.34, y: busY + 0.12 }));
  b.add('black', xform(cyl(0.05, 0.06, 0.16, 12), { rx: Math.PI / 2 - 0.6, z: 0.36, y: busY - 0.16, x: 0.16 }));
  // solar wings along +-x
  for (const sx of [1, -1]) {
    b.add('aluminum', xform(cyl(0.02, 0.02, 0.14, 8), { rz: Math.PI / 2, x: sx * 0.4, y: busY }));
    b.add('solar', xform(box(0.7, 0.56, 0.018), { x: sx * 0.82, y: busY }));
    b.add('aluminum', xform(box(0.72, 0.03, 0.03), { x: sx * 0.82, y: busY + 0.285 }));
    b.add('aluminum', xform(box(0.72, 0.03, 0.03), { x: sx * 0.82, y: busY - 0.285 }));
    b.add('aluminum', xform(box(0.02, 0.58, 0.03), { x: sx * 1.17, y: busY }));
  }
  // dish antenna on top
  const yd = busY + busH / 2 + 0.1;
  b.add('aluminum', xform(cyl(0.03, 0.04, 0.1, 10), { y: yd - 0.05 }));
  const dish: Profile = [];
  for (let i = 0; i <= 8; i++) {
    const rr = (i / 8) * 0.36;
    dish.push([rr, yd + rr * rr * 1.15]);
  }
  b.add('enamelSmooth', lathe(dish, { segments: 28, sharp: 2 }));
  b.add('enamelSmooth', lathe([...dish].reverse().map(([rr, y]) => [rr, y + 0.012] as [number, number]), { segments: 28, sharp: 2 }));
  b.add('aluminum', xform(cyl(0.008, 0.008, 0.24, 6), { y: yd + 0.12 }));
  b.add('darkMetal', xform(cyl(0.03, 0.015, 0.05, 10), { y: yd + 0.25 }));
  // whip antenna
  b.add('aluminum', xform(cyl(0.006, 0.006, 0.4, 6), { x: -0.26, z: -0.26, y: busY + busH / 2 + 0.2, rz: 0.2 }));
  return { main: b };
}

function computer(def: PartDef, advanced: boolean): BuiltPart {
  const b = new GeoBatch();
  const r = def.radius;
  const y0 = -def.height / 2;
  const y1 = def.height / 2;
  const seg = segs(r);
  b.add(advanced ? 'carbon' : 'enamelSmooth', lathe([[r, y0 + 0.06], [r, y1 - 0.06]], { segments: seg, uvScale: 1.2 }));
  flange(b, r, y0 + 0.03, 0.06, 0.03);
  flange(b, r, y1 - 0.03, 0.06, 0.03);
  bolts(b, r + 0.03, y0 + 0.03, boltCount(r), 0.016);
  bolts(b, r + 0.03, y1 - 0.03, boltCount(r), 0.016);
  band(b, r, 0, 0.04, 'blue');
  // avionics boxes around the ring, each with a status light
  const n = advanced ? 10 : 6;
  const bh = def.height - 0.2;
  b.around('black', n, (i) => xform(box(0.24 + (i % 2) * 0.08, bh, 0.07), { z: r + 0.03 }), 0.3);
  if (advanced) b.around('gold', n / 2, () => xform(box(0.2, bh * 0.8, 0.075), { z: r + 0.035 }), 0.3 + Math.PI / n);
  b.around('led', n, () => xform(box(0.035, 0.035, 0.012), { z: r + 0.068, y: bh * 0.25, x: 0.06 }), 0.3);
  // antennas
  const ants = advanced ? 4 : 2;
  b.around('aluminum', ants, () => xform(box(0.02, 0.16, 0.2), { z: r + 0.11 }), 1.0);
  if (advanced) b.around('enamelSmooth', 2, () => xform(new THREE.SphereGeometry(0.09, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), { rx: Math.PI / 2, z: r + 0.01, y: 0.02 }), 2.2);
  label(b, advanced ? 'AFC-2' : 'FC-1', r, 0.0, 0.3 + Math.PI / n + (advanced ? Math.PI / n : 0), 0.09, advanced ? '#e9edf0' : '#16181c');
  endCap(b, r, y1, true, 'darkMetal', 0.05);
  endCap(b, r, y0, false, 'darkMetal', 0.05);
  return { main: b };
}

export const computerBasic = (def: PartDef) => computer(def, false);
export const computerAdvanced = (def: PartDef) => computer(def, true);
