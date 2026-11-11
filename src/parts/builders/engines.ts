/** Engines: bell nozzles with heat tint, turbopumps, plumbing, thrust frames. */
import * as THREE from 'three';
import { GeoBatch, bellProfile, box, cyl, lathe, pipe, ring, xform, type Profile } from '../geo';
import type { PartDef } from '../types';
import { band, boltCount, bolts, endCap, engineShroud, flange, label, segs, type BuiltPart } from './common';

interface LiquidSpec {
  rThroat: number;
  rExit: number;
  bellLength: number;
  rChamber: number;
  /** Fraction of the bell (from the exit) built as a dark radiative extension. */
  extension?: number;
  pumps: number;
  pumpMat: string;
  pipeMat: string;
  struts: number;
}

/** A strut between two points. */
function strut(a: THREE.Vector3, b: THREE.Vector3, radius: number): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const g = cyl(radius, radius, len, 8);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  g.applyQuaternion(q);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return g;
}

function liquidEngine(def: PartDef, s: LiquidSpec): BuiltPart {
  const b = new GeoBatch();
  const r = def.radius;
  const y0 = -def.height / 2;
  const y1 = def.height / 2;
  const yT = y0 + s.bellLength; // throat
  const chamberH = Math.min(s.rChamber * 2.4, y1 - yT - 0.22);
  const yC = yT + chamberH; // top of chamber
  const seg = segs(s.rExit);

  // mounting plate + flange
  b.add('aluminum', lathe([[r * 0.25, y1 - 0.08], [r - 0.01, y1 - 0.08], [r - 0.01, y1], [r * 0.25, y1]], { segments: segs(r) }));
  flange(b, r, y1 - 0.04);
  bolts(b, r + 0.035, y1 - 0.04, boltCount(r));
  b.add('darkMetal', lathe([[r * 0.25, y1], [0, y1 - 0.02]], { segments: 24 }));

  // nozzle bell (heat tinted) + dark inside
  const split = s.extension ?? 0;
  const full = bellProfile(s.rThroat, s.rExit, y0, yT, 16, 0.52);
  if (split > 0) {
    const cut = Math.round(16 * split);
    b.add('carbon', lathe(full.slice(0, cut + 1), { segments: seg, uvScale: 0.8, sharp: 2 }));
    b.add('nozzle', lathe(full.slice(cut), { segments: seg, sharp: 2 }));
    const [jr, jy] = full[cut];
    b.add('steel', xform(ring(jr + 0.012, 0.022, seg), { y: jy }));
  } else {
    b.add('nozzle', lathe(full, { segments: seg, sharp: 2 }));
  }
  const inner: Profile = full.map(([rr, y]) => [Math.max(0.01, rr - 0.012), y] as [number, number]);
  b.add('nozzleInner', lathe(inner, { segments: seg, sharp: 2 }));
  b.add('steel', xform(ring(s.rExit + 0.004, 0.02 + s.rExit * 0.012, seg), { y: y0 + 0.02 }));
  // stiffening hat bands
  for (const t of [0.22, 0.45, 0.7]) {
    const i = Math.round(16 * t);
    if (split > 0 && t < split) continue;
    b.add('steel', xform(ring(full[i][0] + 0.008, 0.012 + s.rExit * 0.008, seg), { y: full[i][1] }));
  }

  // combustion chamber + injector dome
  const rc = s.rChamber;
  b.add('darkMetal', lathe([
    [s.rThroat, yT - 0.01], [rc * 0.75, yT + chamberH * 0.22], [rc, yT + chamberH * 0.4], [rc, yC - rc * 0.35],
    [rc * 0.8, yC - rc * 0.08], [rc * 0.35, yC + rc * 0.12], [0, yC + rc * 0.15],
  ], { segments: 28, sharp: 0.9 }));
  b.add('steel', xform(ring(rc + 0.006, 0.02 + rc * 0.05, 28), { y: yC - rc * 0.4 }));
  b.add('steel', xform(ring(s.rThroat + 0.01, 0.018 + rc * 0.05, 28), { y: yT }));
  // gimbal block between chamber and plate
  b.add('steel', xform(cyl(rc * 0.42, rc * 0.5, y1 - 0.08 - (yC + rc * 0.1), 12), { y: (y1 - 0.08 + yC + rc * 0.1) / 2 }));

  // thrust frame struts from plate edge to chamber
  const top = y1 - 0.08;
  for (let i = 0; i < s.struts; i++) {
    const a = (i / s.struts) * Math.PI * 2 + 0.3;
    const a2 = a + (Math.PI / s.struts) * 0.8;
    const p0 = new THREE.Vector3(Math.sin(a) * r * 0.86, top, Math.cos(a) * r * 0.86);
    const p1 = new THREE.Vector3(Math.sin(a2) * rc * 0.95, yC - rc * 0.45, Math.cos(a2) * rc * 0.95);
    b.add('aluminum', strut(p0, p1, 0.022 + r * 0.012));
  }

  // turbopumps: fat cylinders beside the chamber with domed ends
  for (let i = 0; i < s.pumps; i++) {
    const a = (i / s.pumps) * Math.PI * 2 + 1.1;
    const pr = rc * 0.5;
    const pl = rc * 1.5;
    const d = rc + pr + 0.05;
    const py = yC - rc * 0.2 - i * 0.05;
    b.add(s.pumpMat, xform(cyl(pr, pr, pl, 16), { y: py, z: d }).rotateY(a));
    b.add('steel', xform(new THREE.SphereGeometry(pr * 0.98, 14, 8), { y: py + pl / 2, z: d, s: [1, 0.55, 1] }).rotateY(a));
    b.add('steel', xform(new THREE.SphereGeometry(pr * 0.98, 14, 8), { y: py - pl / 2, z: d, s: [1, 0.55, 1] }).rotateY(a));
    b.add('steel', xform(ring(pr + 0.008, 0.016, 16, 6), { y: py + pl * 0.2, z: d }).rotateY(a));
    b.add('steel', xform(ring(pr + 0.008, 0.016, 16, 6), { y: py - pl * 0.2, z: d }).rotateY(a));
    // feed line from the plate down into the pump
    const P = (rad: number, y: number, da = 0): [number, number, number] => [Math.sin(a + da) * rad, y, Math.cos(a + da) * rad];
    b.add(s.pipeMat, pipe([P(d * 0.9, top), P(d, top - 0.12), P(d, py + pl / 2 + pr * 0.3)], pr * 0.42, 12, 8));
    // high-pressure line from the pump into the injector
    b.add('aluminum', pipe([P(d, py - pl / 2 - pr * 0.3), P(d * 0.9, py - pl / 2 - pr * 0.9, 0.5), P(rc * 0.9, yC - rc * 0.3, 0.9)], pr * 0.3, 14, 8));
    // turbine exhaust / coolant line wrapping around the bell
    const wrapI = Math.round(16 * (0.55 + i * 0.12));
    const [wr, wy] = full[Math.min(15, wrapI)];
    const pts: Array<[number, number, number]> = [P(d, py - pl * 0.1, 0.25)];
    for (let k = 1; k <= 6; k++) pts.push([Math.sin(a + 0.25 + k * 0.5) * (wr + 0.06), wy + 0.05 - k * 0.012, Math.cos(a + 0.25 + k * 0.5) * (wr + 0.06)]);
    b.add(s.pipeMat, pipe(pts, 0.014 + rc * 0.07, 28, 7));
  }

  // two gimbal actuators at 90 degrees
  for (const a of [0.2, 0.2 + Math.PI / 2]) {
    const p0 = new THREE.Vector3(Math.sin(a) * r * 0.62, top, Math.cos(a) * r * 0.62);
    const i = 12;
    const p1 = new THREE.Vector3(Math.sin(a) * (full[i][0] + 0.03), full[i][1], Math.cos(a) * (full[i][0] + 0.03));
    const mid = p0.clone().lerp(p1, 0.55);
    b.add('aluminum', strut(p0, mid, 0.03 + r * 0.014));
    b.add('steel', strut(mid, p1, 0.016 + r * 0.008));
  }
  // avionics box + harness on the plate underside
  b.add('black', xform(box(r * 0.3, 0.1, r * 0.2), { y: top - 0.06, z: r * 0.55 }).rotateY(3.6));

  return { main: b, shroud: engineShroud(def) };
}

export const spark = (def: PartDef) => liquidEngine(def, {
  rThroat: 0.1, rExit: 0.43, bellLength: 0.86, rChamber: 0.17, pumps: 1, pumpMat: 'steel', pipeMat: 'copper', struts: 6,
});

export const hammer = (def: PartDef) => liquidEngine(def, {
  rThroat: 0.2, rExit: 0.86, bellLength: 1.5, rChamber: 0.33, pumps: 2, pumpMat: 'steel', pipeMat: 'copper', struts: 8,
});

export const frost = (def: PartDef) => liquidEngine(def, {
  rThroat: 0.1, rExit: 1.14, bellLength: 2.45, rChamber: 0.2, extension: 0.5, pumps: 2, pumpMat: 'gold', pipeMat: 'aluminum', struts: 8,
});

/** Solid rocket booster: long segmented white case with a flared aft skirt. */
export function thumper(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const r = def.radius;
  const y0 = -def.height / 2;
  const y1 = def.height / 2;
  const seg = segs(r);

  // nozzle
  const bell = bellProfile(0.2, 0.5, y0, y0 + 0.85, 12, 0.55);
  b.add('nozzle', lathe(bell, { segments: seg, sharp: 2 }));
  b.add('nozzleInner', lathe(bell.map(([rr, y]) => [rr - 0.012, y] as [number, number]), { segments: seg, sharp: 2 }));
  b.add('steel', xform(ring(0.505, 0.02, seg), { y: y0 + 0.02 }));
  // flared aft skirt
  b.add('darkMetal', lathe([[0.26, y0 + 0.66], [r + 0.1, y0 + 0.5]], { segments: seg }));
  b.add('enamelSmooth', lathe([[r + 0.1, y0 + 0.5], [r + 0.1, y0 + 0.74], [r, y0 + 1.25]], { segments: seg, sharp: 0.3 }));
  b.around('aluminum', 12, () => xform(box(0.04, 0.5, 0.04), { z: r + 0.07, y: y0 + 0.98, rx: -0.19 }));
  // motor case
  const yTop = y1 - 0.3;
  b.add('enamel', lathe([[r, y0 + 1.25], [r, yTop]], { segments: seg, uvScale: 2.5 }));
  const joints = 3;
  for (let i = 1; i <= joints; i++) {
    const y = y0 + 1.25 + ((yTop - y0 - 1.25) * i) / (joints + 1);
    b.add('darkMetal', lathe([[r, y - 0.07], [r + 0.022, y - 0.05], [r + 0.022, y + 0.05], [r, y + 0.07]], { segments: seg }));
    bolts(b, r + 0.022, y, 30, 0.014);
  }
  // forward skirt
  b.add('aluminum', lathe([[r * 0.99, yTop], [r * 0.99, y1]], { segments: seg, uvScale: 1 }));
  flange(b, r, y1 - 0.04);
  flange(b, r, yTop, 0.05, 0.02);
  bolts(b, r + 0.035, y1 - 0.04, boltCount(r));
  endCap(b, r, y1, true);
  band(b, r, yTop - 0.35, 0.3, 'black');
  band(b, r, y0 + 1.4, 0.06, 'black');
  // systems tunnel + attach brackets (inboard side is -z)
  b.add('enamelSmooth', xform(box(0.12, yTop - y0 - 1.6, 0.05), { z: r + 0.02, y: (yTop + y0 + 1.25) / 2 }).rotateY(1.2));
  for (const y of [2.6, -2.6]) b.add('darkMetal', xform(box(0.3, 0.2, 0.1), { z: -(r + 0.01), y }));
  label(b, 'SRB', r, 1.4, 0, 0.26);
  label(b, 'TH-1  SOLID', r, 1.12, 0, 0.11);
  label(b, 'DANGER', r, -2.2, 0.0, 0.14, '#b3261e', true);
  label(b, 'SRB', r, 1.4, Math.PI, 0.26);
  return { main: b };
}

/** Gridded ion thruster with gold foil and xenon bottles. */
export function whisper(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const r = def.radius;
  const y0 = -def.height / 2;
  const y1 = def.height / 2;
  b.add('aluminum', lathe([[r * 0.2, y1 - 0.07], [r - 0.01, y1 - 0.07], [r - 0.01, y1], [r * 0.2, y1]], { segments: 32 }));
  flange(b, r, y1 - 0.035, 0.06);
  bolts(b, r + 0.035, y1 - 0.035, boltCount(r));
  b.add('darkMetal', lathe([[r * 0.2, y1], [0, y1 - 0.02]], { segments: 16 }));
  // gold-foil power unit
  b.add('gold', lathe([[0.4, y0 + 0.34], [0.44, y0 + 0.4], [0.44, y1 - 0.07]], { segments: 32, uvScale: 0.6 }));
  // xenon bottles
  b.around('enamelSmooth', 4, () => xform(new THREE.SphereGeometry(0.15, 16, 12), { z: 0.5, y: y1 - 0.26 }), 0.4);
  b.around('steel', 4, () => xform(cyl(0.025, 0.025, 0.16, 8), { z: 0.5, y: y1 - 0.42 }), 0.4);
  // discharge chamber + glowing grid
  b.add('darkMetal', lathe([[0.3, y0 + 0.02], [0.33, y0 + 0.06], [0.33, y0 + 0.3], [0.4, y0 + 0.34]], { segments: 32, sharp: 0.4 }));
  b.add('ionGlow', lathe([[0, y0 + 0.05], [0.29, y0 + 0.03]], { segments: 32 }));
  b.add('steel', xform(ring(0.3, 0.018, 32), { y: y0 + 0.02 }));
  b.add('steel', xform(ring(0.19, 0.008, 32), { y: y0 + 0.028 }));
  b.add('steel', xform(ring(0.09, 0.008, 24), { y: y0 + 0.034 }));
  // neutraliser cathode
  b.add('steel', xform(cyl(0.022, 0.022, 0.22, 8), { z: 0.37, y: y0 + 0.14, rx: 0.25 }).rotateY(2.2));
  b.add('ionGlow', xform(cyl(0.012, 0.024, 0.03, 8), { z: 0.4, y: y0 + 0.03 }).rotateY(2.2));
  label(b, 'Xe', 0.44, y1 - 0.28, 1.2, 0.12, '#16181c');
  return { main: b };
}
