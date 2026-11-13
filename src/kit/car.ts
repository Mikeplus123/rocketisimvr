/**
 * The crashed sedan of the opening (hero model). Built from many small
 * bevelled pieces: hollow body shell from extruded side panels, greenhouse
 * with real pillars and transparent glass, crumpled hood over an engine bay,
 * and a full interior (seats, dashboard with instrument cluster, steering
 * wheel with a deployed airbag, centre console, glovebox that opens,
 * rear-view mirror, debris). Every material is MeshStandard and every panel
 * has thickness, so the flashlight lights the cabin properly and the shell
 * shadows the ground without blacking out its own interior.
 *
 * Local frame: +X = right (passenger side), +Y = up, -Z = front (hood).
 * Origin on the ground under the middle of the car. Left-hand drive.
 */
import * as THREE from 'three';
import { GeoBatch, bevelBox, cyl, lathe, rawBox, xform, type Xf } from '../parts/geo';
import { makeCanvas, rng } from '../parts/textures';
import { kitMaterial } from './kit';

const H = Math.PI / 2;

export interface Sedan {
  group: THREE.Group;
  /** Driver door pivot: rotation.y = -angle (0 closed, ~1.15 fully open). */
  door: THREE.Group;
  /** Glovebox lid pivot: rotation.x = angle (0 closed, ~1.3 open). */
  glovebox: THREE.Group;
  /** Instrument cluster glow (flickers). */
  cluster: THREE.MeshStandardMaterial;
  /** Local positions: driver's eye, top of the crumpled hood (steam / fire), the opened glovebox lid, passenger seat. */
  eye: THREE.Vector3;
  hood: THREE.Vector3;
  gloveSpot: THREE.Vector3;
  seatSpot: THREE.Vector3;
}

let mats: Record<string, THREE.Material> | null = null;

function crackTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 256);
  ctx.clearRect(0, 0, 512, 256);
  ctx.fillStyle = 'rgba(150,175,190,0.10)';
  ctx.fillRect(0, 0, 512, 256);
  const r = rng(77);
  const web = (cx: number, cy: number, n: number, len: number) => {
    const ends: Array<[number, number, number]> = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + r() * 0.4;
      let x = cx;
      let y = cy;
      ctx.strokeStyle = `rgba(235,245,250,${0.55 + r() * 0.4})`;
      ctx.lineWidth = 0.8 + r() * 1.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      const l = len * (0.5 + r() * 0.8);
      for (let k = 0; k < 6; k++) {
        x += Math.cos(a + (r() - 0.5) * 0.5) * (l / 6);
        y += Math.sin(a + (r() - 0.5) * 0.5) * (l / 6);
        ctx.lineTo(x, y);
      }
      ctx.stroke();
      ends.push([a, x, y]);
    }
    // rings between the rays
    ctx.lineWidth = 0.8;
    for (let ring = 1; ring <= 4; ring++) {
      ctx.strokeStyle = `rgba(230,240,246,${0.5 - ring * 0.08})`;
      ctx.beginPath();
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        const rr = (len * ring) / 6 + (r() - 0.5) * 6;
        const x = cx + Math.cos(a) * rr;
        const y = cy + Math.sin(a) * rr;
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    // crazed white centre
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, len * 0.22);
    g.addColorStop(0, 'rgba(240,246,250,0.75)');
    g.addColorStop(1, 'rgba(240,246,250,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - len, cy - len, len * 2, len * 2);
  };
  web(150, 120, 15, 170);
  web(400, 70, 9, 80);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function clusterTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 96);
  ctx.fillStyle = '#020202';
  ctx.fillRect(0, 0, 256, 96);
  const dial = (cx: number, val: number) => {
    ctx.strokeStyle = '#ff9a3c';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, 52, 34, Math.PI * 0.8, Math.PI * 2.2);
    ctx.stroke();
    ctx.lineWidth = 2;
    for (let i = 0; i <= 8; i++) {
      const a = Math.PI * 0.8 + (i / 8) * Math.PI * 1.4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 28, 52 + Math.sin(a) * 28);
      ctx.lineTo(cx + Math.cos(a) * 34, 52 + Math.sin(a) * 34);
      ctx.stroke();
    }
    const a = Math.PI * 0.8 + val * Math.PI * 1.4;
    ctx.strokeStyle = '#ff5040';
    ctx.beginPath();
    ctx.moveTo(cx, 52);
    ctx.lineTo(cx + Math.cos(a) * 26, 52 + Math.sin(a) * 26);
    ctx.stroke();
  };
  dial(64, 0.02);
  dial(192, 0.0);
  ctx.fillStyle = '#ff3020';
  ctx.fillRect(116, 30, 24, 14);
  ctx.fillStyle = '#ffb020';
  ctx.fillRect(116, 54, 10, 10);
  ctx.fillRect(130, 54, 10, 10);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function carMats(): Record<string, THREE.Material> {
  if (mats) return mats;
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  const cluster = clusterTexture();
  mats = {
    cPaint: std({ color: 0x7d8c96, roughness: 0.42, metalness: 0.25 }),
    cUnder: std({ color: 0x17191b, roughness: 0.85, metalness: 0.2 }),
    cTrim: std({ color: 0x0e0f10, roughness: 0.7, metalness: 0.1 }),
    cDash: std({ color: 0x232527, roughness: 0.82, metalness: 0.02 }),
    cSeat: std({ color: 0x4a4038, roughness: 0.88, metalness: 0 }),
    cSeatDark: std({ color: 0x2c2723, roughness: 0.9, metalness: 0 }),
    cCarpet: std({ color: 0x1a1a1c, roughness: 1, metalness: 0 }),
    cHeadliner: std({ color: 0x8b8a84, roughness: 1, metalness: 0 }),
    cAirbag: std({ color: 0xdedbd0, roughness: 0.95, metalness: 0 }),
    cChrome: std({ color: 0xc8ccd0, roughness: 0.18, metalness: 0.95 }),
    cRim: std({ color: 0x9a9da0, roughness: 0.32, metalness: 0.9 }),
    cPaper: std({ color: 0xcfc8b6, roughness: 0.95, metalness: 0 }),
    cBag: std({ color: 0x3d4a36, roughness: 0.95, metalness: 0 }),
    cTail: std({ color: 0x5a0a08, roughness: 0.3, metalness: 0.1, emissive: 0x400000, emissiveIntensity: 0.3 }),
    cLens: std({ color: 0xc8d4dc, roughness: 0.1, metalness: 0.3, transparent: true, opacity: 0.55 }),
    cButton: std({ color: 0x300000, emissive: 0xff2010, emissiveIntensity: 0.9, roughness: 0.5 }),
    glassCrack: std({ map: crackTexture(), color: 0xffffff, transparent: true, roughness: 0.12, metalness: 0.1, side: THREE.DoubleSide, depthWrite: false }),
    glassSide: std({ color: 0x9fb4c0, transparent: true, opacity: 0.2, roughness: 0.08, metalness: 0.2, side: THREE.DoubleSide, depthWrite: false }),
    cCluster: std({ color: 0x050505, map: cluster, emissive: 0xffffff, emissiveMap: cluster, emissiveIntensity: 0.6, roughness: 0.4 }),
  };
  return mats;
}

function mat(key: string): THREE.Material {
  return carMats()[key] ?? kitMaterial(key);
}

/** Flat shape in the (z, y) side view, extruded to a thickness and centred on x. */
function sidePlate(pts: Array<[number, number]>, thick: number, x: number, holes: Array<Array<[number, number]>> = [], bevel = 0.012): THREE.BufferGeometry {
  const s = new THREE.Shape();
  pts.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
  s.closePath();
  for (const h of holes) {
    const p = new THREE.Path();
    h.forEach(([z, y], i) => (i ? p.lineTo(z, y) : p.moveTo(z, y)));
    p.closePath();
    s.holes.push(p);
  }
  const depth = Math.max(0.004, thick - bevel * 2);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, steps: 1, curveSegments: 6 });
  // shape x -> world z, extrusion -> world -x
  g.rotateY(-H);
  g.translate(x + depth / 2, 0, 0);
  return g;
}

const TOP: Array<[number, number]> = [[-2.22, 0.62], [-2.12, 0.8], [-0.98, 0.95], [1.55, 0.97], [2.12, 0.92], [2.24, 0.72]];
const ARCH: Array<[number, number]> = [[-1.38, 0.43], [1.34, 0.43]];
const BOTTOM = 0.3;

function topAt(z: number): number {
  for (let i = 0; i < TOP.length - 1; i++) {
    const [z0, y0] = TOP[i];
    const [z1, y1] = TOP[i + 1];
    if (z >= z0 && z <= z1) return y0 + ((y1 - y0) * (z - z0)) / (z1 - z0);
  }
  return z < TOP[0][0] ? TOP[0][1] : TOP[TOP.length - 1][1];
}

/** Lower body side panel between two stations, with the wheel arches cut out of the bottom edge. */
function bodySide(zA: number, zB: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [[zA, BOTTOM]];
  for (const [zc, rr] of ARCH) {
    if (zc - rr <= zA || zc + rr >= zB) continue;
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI - (i / 10) * Math.PI;
      pts.push([zc + Math.cos(a) * rr, BOTTOM + 0.03 + Math.sin(a) * rr]);
    }
  }
  pts.push([zB, BOTTOM], [zB, topAt(zB)]);
  for (let i = TOP.length - 1; i >= 0; i--) if (TOP[i][0] > zA && TOP[i][0] < zB) pts.push(TOP[i]);
  pts.push([zA, topAt(zA)]);
  return pts;
}

function wheel(b: GeoBatch, x: number, z: number, turn = 0, flat = false): void {
  const side = Math.sign(x);
  const g = new GeoBatch();
  g.add('rubber', lathe([[0.2, -0.11], [0.3, -0.115], [0.326, -0.09], [0.336, -0.04], [0.336, 0.04], [0.326, 0.09], [0.3, 0.115], [0.2, 0.11]], { segments: 26 }));
  g.add('cUnder', cyl(0.2, 0.2, 0.2, 20, true));
  g.add('cRim', cyl(0.205, 0.205, 0.025, 20), { y: 0.1 });
  g.add('cRim', cyl(0.06, 0.07, 0.05, 12), { y: 0.085 });
  g.add('brushedSteel', cyl(0.15, 0.15, 0.02, 18), { y: -0.02 });
  for (let i = 0; i < 5; i++) g.add('cRim', rawBox(0.045, 0.03, 0.15), { y: 0.085, x: Math.sin((i / 5) * Math.PI * 2) * 0.12, z: Math.cos((i / 5) * Math.PI * 2) * 0.12, ry: (i / 5) * Math.PI * 2 });
  for (let i = 0; i < 5; i++) g.add('cUnder', cyl(0.012, 0.012, 0.02, 6), { y: 0.11, x: Math.sin((i / 5) * Math.PI * 2 + 0.6) * 0.04, z: Math.cos((i / 5) * Math.PI * 2 + 0.6) * 0.04 });
  for (const [k, geo] of g.merged()) {
    // wheel axis (lathe Y) -> car X, outer face outwards
    b.add(k, xform(xform(geo, { rz: -side * H }), { x, y: flat ? 0.285 : 0.336, z, ry: turn, s: flat ? [1, 0.86, 1] : 1 }));
  }
}

/** One front seat (cushion, bolsters, reclined back, headrest on posts). */
function seat(b: GeoBatch, x: number): void {
  const add = (m: string, w: number, h: number, d: number, t: Xf) => b.add(m, bevelBox(w, h, d, 0.03), { ...t, x: x + (t.x ?? 0) });
  b.add('cUnder', rawBox(0.42, 0.1, 0.46), { x, y: 0.39, z: 0.05 });
  add('cSeat', 0.5, 0.13, 0.5, { y: 0.5, z: 0.05, rx: 0.06 });
  for (const s of [-1, 1]) add('cSeatDark', 0.075, 0.1, 0.46, { x: s * 0.215, y: 0.56, z: 0.05, rx: 0.06 });
  add('cSeat', 0.46, 0.62, 0.11, { y: 0.87, z: 0.37, rx: 0.2 });
  for (const s of [-1, 1]) add('cSeatDark', 0.075, 0.52, 0.11, { x: s * 0.215, y: 0.85, z: 0.33, rx: 0.2 });
  // stitched panels
  for (let i = 0; i < 3; i++) b.add('cSeatDark', rawBox(0.3, 0.006, 0.008), { x, y: 0.72 + i * 0.14, z: 0.275 + i * 0.03, rx: 0.2 });
  add('cSeat', 0.27, 0.2, 0.1, { y: 1.27, z: 0.47, rx: 0.1 });
  for (const s of [-1, 1]) b.add('cChrome', cyl(0.007, 0.007, 0.14, 6), { x: x + s * 0.07, y: 1.16, z: 0.455, rx: 0.14 });
  // seat adjuster lever and the belt buckle
  b.add('cTrim', rawBox(0.02, 0.03, 0.16), { x: x - Math.sign(x) * 0.24, y: 0.44, z: -0.05 });
  b.add('emergencyRed', rawBox(0.03, 0.05, 0.02), { x: x - Math.sign(x) * 0.26, y: 0.56, z: 0.26 });
}

export function crashedSedan(doorOpen = 0): Sedan {
  const b = new GeoBatch();
  const P = 'cPaint';

  // ------------------------------------------------------------ body shell
  // right side: one piece; left side: fender + rear quarter with the door aperture between them
  b.add(P, sidePlate(bodySide(-2.2, 2.2), 0.1, 0.85));
  b.add(P, sidePlate(bodySide(-2.2, -0.86), 0.1, -0.85));
  b.add(P, sidePlate(bodySide(0.26, 2.2), 0.1, -0.85));
  b.add(P, bevelBox(0.11, 0.11, 1.14, 0.025), { x: -0.85, y: 0.345, z: -0.3 });
  // door seams, handles and fuel flap on the fixed side
  for (const z of [-0.86, 0.26, 1.18]) b.add('cTrim', rawBox(0.008, 0.52, 0.012), { x: 0.902, y: 0.66, z });
  for (const z of [0.12, 1.02]) b.add('cChrome', bevelBox(0.02, 0.025, 0.14, 0.006), { x: 0.908, y: 0.86, z });
  b.add('cTrim', cyl(0.07, 0.07, 0.006, 14), { x: 0.903, y: 0.8, z: 1.75, rz: H });
  b.add('cChrome', bevelBox(0.02, 0.025, 0.14, 0.006), { x: -0.908, y: 0.86, z: 1.02 });
  for (const z of [0.26, 1.18]) b.add('cTrim', rawBox(0.008, 0.52, 0.012), { x: -0.902, y: 0.66, z });
  // rubbing strips
  for (const sx of [-1, 1]) {
    b.add('cTrim', rawBox(0.012, 0.03, 0.9), { x: sx * 0.906, y: 0.58, z: 0.75 });
    if (sx > 0) b.add('cTrim', rawBox(0.012, 0.03, 1.08), { x: sx * 0.906, y: 0.58, z: -0.3 });
  }

  // greenhouse: pillars and roof rails from one plate per side, with window holes
  const GH: Array<[number, number]> = [[-0.98, 0.95], [-0.36, 1.41], [1.02, 1.43], [1.6, 0.97]];
  const winF: Array<[number, number]> = [[-0.8, 0.99], [-0.33, 1.345], [0.24, 1.36], [0.24, 0.99]];
  const winFdoor: Array<[number, number]> = [[-0.9, 0.965], [-0.375, 1.385], [0.27, 1.4], [0.27, 0.965]];
  const winR: Array<[number, number]> = [[0.33, 0.99], [0.33, 1.36], [0.96, 1.37], [1.43, 1.0]];
  b.add(P, sidePlate(GH, 0.05, 0.8, [winF, winR], 0.008));
  b.add(P, sidePlate(GH, 0.05, -0.8, [winFdoor, winR], 0.008));
  b.add('glassSide', sidePlate(winF, 0.006, 0.8, [], 0.001));
  b.add('glassSide', sidePlate(winR, 0.006, 0.8, [], 0.001));
  b.add('glassSide', sidePlate(winR, 0.006, -0.8, [], 0.001));
  // roof, headliner, windscreen header and rear header
  b.add(P, bevelBox(1.64, 0.045, 1.4, 0.02), { y: 1.425, z: 0.33 });
  b.add('cHeadliner', rawBox(1.52, 0.015, 1.3), { y: 1.397, z: 0.33 });
  b.add(P, bevelBox(1.6, 0.05, 0.07, 0.015), { y: 1.405, z: -0.35 });
  b.add(P, bevelBox(1.6, 0.05, 0.07, 0.015), { y: 1.42, z: 1.02 });
  // glass: cracked windscreen, rear window
  b.add('glassCrack', rawBox(1.56, 0.772, 0.008), { y: 1.18, z: -0.67, rx: 0.933 });
  b.add('glassSide', rawBox(1.54, 0.74, 0.008), { y: 1.2, z: 1.31, rx: -0.9 });
  // cowl with wipers (one knocked askew)
  b.add('cTrim', bevelBox(1.66, 0.05, 0.2, 0.015), { y: 0.95, z: -1.05 });
  b.add('cTrim', rawBox(0.5, 0.012, 0.018), { x: 0.36, y: 0.99, z: -0.98, rz: 0.04 });
  b.add('cTrim', rawBox(0.5, 0.012, 0.018), { x: -0.3, y: 1.06, z: -0.9, rz: -0.5 });

  // floor, sills, firewall, rear bulkhead, parcel shelf, trunk
  b.add('cUnder', rawBox(1.72, 0.05, 4.2), { y: 0.3 });
  b.add('cCarpet', rawBox(1.6, 0.02, 2.5), { y: 0.335, z: 0.28 });
  b.add('cCarpet', bevelBox(0.22, 0.1, 1.9, 0.03), { y: 0.37, z: 0.5 });
  b.add('cUnder', rawBox(1.62, 0.64, 0.05), { y: 0.64, z: -0.98 });
  b.add('cUnder', rawBox(1.62, 0.62, 0.04), { y: 0.64, z: 1.52 });
  b.add('cTrim', rawBox(1.56, 0.03, 0.34), { y: 0.965, z: 1.42 });
  b.add(P, bevelBox(1.7, 0.05, 0.62, 0.02), { y: 0.945, z: 1.9, rx: 0.04 });
  b.add(P, bevelBox(1.72, 0.42, 0.06, 0.02), { y: 0.7, z: 2.21 });
  // wheel wells
  for (const sx of [-1, 1]) for (const [zc] of ARCH) b.add('cUnder', bevelBox(0.3, 0.52, 0.92, 0.04), { x: sx * 0.66, y: 0.55, z: zc });

  // ------------------------------------------------------------ front: crumpled hood, engine bay, fascia
  b.add('cUnder', rawBox(1.56, 0.3, 1.0), { y: 0.5, z: -1.52 });
  b.add('graphite', bevelBox(0.62, 0.3, 0.5, 0.04), { y: 0.72, z: -1.5, rz: 0.05 });
  b.add('brushedSteel', bevelBox(0.5, 0.06, 0.4, 0.02), { y: 0.89, z: -1.5, rz: 0.05 });
  for (let i = 0; i < 4; i++) b.add('cTrim', cyl(0.02, 0.02, 0.3, 8), { x: -0.2 + i * 0.13, y: 0.93, z: -1.5, rx: H });
  b.add('cTrim', bevelBox(0.26, 0.2, 0.18, 0.02), { x: 0.52, y: 0.72, z: -1.28 });
  b.add('safetyYellow', cyl(0.035, 0.035, 0.03, 10), { x: -0.5, y: 0.82, z: -1.3 });
  b.add('brushedSteel', rawBox(1.1, 0.34, 0.05), { y: 0.6, z: -2.02, rx: -0.25 });
  // hood in three buckled plates
  b.add(P, bevelBox(1.66, 0.035, 0.5, 0.015), { y: 0.87, z: -1.84, rx: -0.42, rz: 0.03 });
  b.add(P, bevelBox(1.66, 0.035, 0.42, 0.015), { y: 0.955, z: -1.42, rx: 0.2, rz: -0.05 });
  b.add(P, bevelBox(1.66, 0.035, 0.3, 0.015), { y: 0.935, z: -1.1, rx: -0.08 });
  // nose panel, grille, bumper pushed in on the left, lights, plate
  b.add(P, bevelBox(1.7, 0.26, 0.06, 0.02), { y: 0.64, z: -2.16, ry: 0.05 });
  b.add('cTrim', rawBox(1.0, 0.16, 0.03), { y: 0.64, z: -2.2, ry: 0.05 });
  for (let i = 0; i < 4; i++) b.add('cChrome', rawBox(0.98, 0.012, 0.04), { y: 0.58 + i * 0.04, z: -2.205, ry: 0.05 });
  b.add('cTrim', bevelBox(1.86, 0.22, 0.2, 0.05), { y: 0.42, z: -2.2, ry: 0.07, rz: 0.05 });
  b.add('cUnder', rawBox(1.3, 0.08, 0.05), { y: 0.33, z: -2.26, ry: 0.07, rz: 0.05 });
  b.add('cLens', bevelBox(0.36, 0.13, 0.05, 0.02), { x: 0.64, y: 0.67, z: -2.2 });
  b.add('cChrome', rawBox(0.3, 0.09, 0.02), { x: 0.64, y: 0.67, z: -2.17 });
  b.add('cUnder', bevelBox(0.36, 0.13, 0.05, 0.02), { x: -0.62, y: 0.66, z: -2.14, ry: 0.3 });
  b.add('enamelWhite', rawBox(0.42, 0.11, 0.01), { x: 0.1, y: 0.42, z: -2.31, rz: 0.35 });
  // rear: bumper, tail lights, plate, exhaust
  b.add('cTrim', bevelBox(1.86, 0.22, 0.2, 0.05), { y: 0.42, z: 2.2 });
  for (const sx of [-1, 1]) b.add('cTail', bevelBox(0.38, 0.12, 0.05, 0.02), { x: sx * 0.63, y: 0.78, z: 2.235 });
  b.add('enamelWhite', rawBox(0.42, 0.11, 0.01), { y: 0.62, z: 2.245 });
  b.add('brushedSteel', cyl(0.03, 0.03, 0.2, 10), { x: 0.5, y: 0.3, z: 2.2, rx: H });
  // right mirror, antenna
  b.add(P, bevelBox(0.17, 0.1, 0.07, 0.02), { x: 0.99, y: 1.02, z: -0.74 });
  b.add('cChrome', rawBox(0.14, 0.075, 0.004), { x: 0.99, y: 1.02, z: -0.702 });
  b.add('cTrim', cyl(0.004, 0.004, 0.5, 5), { x: 0.6, y: 1.68, z: 0.95, rx: -0.3 });

  wheel(b, -0.83, -1.38, 0.42, true);
  wheel(b, 0.83, -1.38, 0.42);
  wheel(b, -0.83, 1.34);
  wheel(b, 0.83, 1.34);

  // ------------------------------------------------------------ interior
  seat(b, -0.37);
  seat(b, 0.37);
  // rear bench
  b.add('cSeat', bevelBox(1.38, 0.15, 0.5, 0.04), { y: 0.5, z: 1.03, rx: 0.05 });
  b.add('cSeat', bevelBox(1.38, 0.56, 0.12, 0.04), { y: 0.85, z: 1.36, rx: 0.25 });
  for (const sx of [-1, 1]) b.add('cSeat', bevelBox(0.24, 0.16, 0.09, 0.03), { x: sx * 0.4, y: 1.2, z: 1.46, rx: 0.2 });
  b.add('cSeatDark', rawBox(0.008, 0.5, 0.01), { y: 0.84, z: 1.295, rx: 0.25 });
  // dashboard: body, padded top, knee panel, instrument binnacle, centre stack
  b.add('cDash', bevelBox(1.58, 0.22, 0.34, 0.04), { y: 0.84, z: -0.79 });
  b.add('cDash', bevelBox(1.58, 0.05, 0.42, 0.02), { y: 0.957, z: -0.78, rx: -0.05 });
  b.add('cTrim', rawBox(1.58, 0.2, 0.08), { y: 0.66, z: -0.88 });
  b.add('cDash', bevelBox(0.42, 0.1, 0.18, 0.03), { x: -0.37, y: 1.0, z: -0.67 });
  b.add('cCluster', new THREE.PlaneGeometry(0.32, 0.12), { x: -0.37, y: 0.915, z: -0.612, rx: -0.22 });
  b.add('cTrim', bevelBox(0.3, 0.34, 0.07, 0.02), { y: 0.76, z: -0.63, rx: -0.18 });
  b.add('glass', new THREE.PlaneGeometry(0.22, 0.13), { y: 0.845, z: -0.578, rx: -0.18 });
  for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) b.add('cUnder', rawBox(0.1, 0.008, 0.012), { x: sx * 0.62, y: 0.87 + i * 0.022, z: -0.615 });
  for (let i = 0; i < 3; i++) b.add('cChrome', cyl(0.018, 0.018, 0.02, 10), { x: -0.08 + i * 0.08, y: 0.72, z: -0.585, rx: H - 0.18 });
  b.add('cButton', rawBox(0.035, 0.022, 0.008), { y: 0.675, z: -0.575, rx: -0.18 });
  // glovebox recess (the lid is a separate pivot)
  b.add('black', rawBox(0.42, 0.16, 0.012), { x: 0.37, y: 0.83, z: -0.616 });
  // steering column, stalks, wheel with spokes
  b.add('cTrim', cyl(0.028, 0.034, 0.3, 10), { x: -0.37, y: 0.915, z: -0.555, rx: H - 0.5 });
  for (const s of [-1, 1]) b.add('cTrim', cyl(0.007, 0.01, 0.14, 6), { x: -0.37 + s * 0.09, y: 0.94, z: -0.5, rz: H + s * 0.2 });
  {
    const w = new GeoBatch();
    w.add('cTrim', new THREE.TorusGeometry(0.185, 0.017, 10, 30));
    w.add('cTrim', bevelBox(0.34, 0.03, 0.018, 0.006), { y: 0.0 });
    w.add('cTrim', bevelBox(0.03, 0.17, 0.018, 0.006), { y: -0.09 });
    w.add('cDash', cyl(0.065, 0.07, 0.04, 14), { rx: H });
    for (const [k, geo] of w.merged()) b.add(k, xform(geo, { x: -0.37, y: 0.985, z: -0.44, rx: -0.5 }));
  }
  // airbags: driver (hanging from the hub, half deflated), passenger (sagging over the dash)
  const blob = (x: number, y: number, z: number, r: number, sx: number, sy: number, sz: number, rx = 0) => b.add('cAirbag', xform(new THREE.SphereGeometry(r, 14, 10), { s: [sx, sy, sz] }), { x, y, z, rx });
  blob(-0.37, 0.9, -0.4, 0.13, 1.15, 0.9, 0.4, -0.5);
  blob(-0.35, 0.78, -0.36, 0.12, 1.2, 0.7, 0.5, -0.2);
  blob(-0.4, 0.68, -0.3, 0.1, 1.2, 0.5, 0.8);
  blob(0.37, 1.0, -0.52, 0.24, 1.0, 0.62, 0.8, 0.3);
  blob(0.34, 0.86, -0.43, 0.16, 1.2, 0.7, 0.6);
  // centre console: body, armrest, gear lever with boot, handbrake, cup holders, a crushed cup
  b.add('cDash', bevelBox(0.22, 0.2, 0.95, 0.03), { y: 0.46, z: 0.02 });
  b.add('cSeatDark', bevelBox(0.2, 0.06, 0.34, 0.025), { y: 0.59, z: 0.3 });
  b.add('cTrim', new THREE.ConeGeometry(0.045, 0.07, 10), { y: 0.595, z: -0.2 });
  b.add('cChrome', cyl(0.009, 0.009, 0.14, 6), { y: 0.68, z: -0.19, rx: 0.2 });
  b.add('cTrim', new THREE.SphereGeometry(0.028, 10, 8), { y: 0.755, z: -0.175 });
  b.add('cTrim', bevelBox(0.035, 0.04, 0.2, 0.01), { x: 0.06, y: 0.6, z: 0.03, rx: -0.3 });
  for (const dz of [-0.04, 0.06]) b.add('black', cyl(0.038, 0.038, 0.012, 12), { x: -0.045, y: 0.563, z: dz });
  b.add('cPaper', cyl(0.036, 0.028, 0.1, 10), { x: -0.045, y: 0.6, z: -0.04, rz: 0.2 });
  // pedals, mirror (knocked crooked), sun visors
  for (const [px, w] of [[-0.52, 0.05], [-0.4, 0.07], [-0.26, 0.05]] as const) b.add('cTrim', bevelBox(w, 0.09, 0.02, 0.006), { x: px, y: 0.45, z: -0.86, rx: -0.5 });
  b.add('cTrim', cyl(0.008, 0.008, 0.09, 6), { y: 1.35, z: -0.44, rx: 0.5 });
  b.add('cTrim', bevelBox(0.25, 0.07, 0.03, 0.01), { y: 1.3, z: -0.41, rz: 0.22, ry: 0.15 });
  b.add('cChrome', rawBox(0.23, 0.055, 0.004), { y: 1.3, z: -0.393, rz: 0.22, ry: 0.15 });
  b.add('cHeadliner', bevelBox(0.36, 0.014, 0.15, 0.005), { x: -0.37, y: 1.33, z: -0.34, rx: 1.0 });
  b.add('cHeadliner', bevelBox(0.36, 0.014, 0.15, 0.005), { x: 0.37, y: 1.385, z: -0.26 });
  // inner door cards on the fixed side, belts
  b.add('cDash', rawBox(0.03, 0.5, 1.06), { x: 0.79, y: 0.68, z: -0.3 });
  b.add('cSeatDark', bevelBox(0.07, 0.06, 0.5, 0.02), { x: 0.75, y: 0.72, z: -0.25 });
  b.add('cDash', rawBox(0.03, 0.5, 0.86), { x: 0.79, y: 0.68, z: 0.74 });
  b.add('cDash', rawBox(0.03, 0.5, 0.86), { x: -0.79, y: 0.68, z: 0.74 });
  for (const sx of [-1, 1]) b.add('cTrim', rawBox(0.045, 0.82, 0.005), { x: sx * 0.68, y: 0.9, z: 0.3, rz: sx * 0.2 });
  // debris: papers and a folder on the passenger seat, glass pebbles, a backpack and a jacket in the back
  b.add('cPaper', rawBox(0.21, 0.004, 0.29), { x: 0.4, y: 0.585, z: 0.02, ry: 0.5 });
  b.add('cPaper', rawBox(0.21, 0.004, 0.29), { x: 0.3, y: 0.59, z: 0.1, ry: -0.3 });
  b.add('safetyOrange', rawBox(0.23, 0.012, 0.31), { x: 0.42, y: 0.58, z: 0.12, ry: 0.15 });
  const r = rng(5);
  for (let i = 0; i < 26; i++) {
    const onDash = i < 12;
    b.add('glassSide', rawBox(0.012 + r() * 0.012, 0.008, 0.012 + r() * 0.01), {
      x: onDash ? -0.6 + r() * 0.9 : -0.55 + r() * 0.36, y: onDash ? 0.992 : 0.575, z: onDash ? -0.9 + r() * 0.26 : -0.15 + r() * 0.4, ry: r() * 3,
    });
  }
  b.add('cBag', bevelBox(0.32, 0.4, 0.2, 0.05), { x: 0.34, y: 0.78, z: 1.08, rx: 0.3, rz: 0.1 });
  b.add('cTrim', bevelBox(0.22, 0.16, 0.05, 0.02), { x: 0.34, y: 0.72, z: 0.97, rx: 0.3, rz: 0.1 });
  b.add('cSeatDark', bevelBox(0.5, 0.07, 0.36, 0.03), { x: -0.32, y: 0.6, z: 1.02, ry: 0.3 });

  const group = b.build(mat, true);
  group.name = 'sedan';
  group.traverse((o) => {
    const k = (o.userData.matKey as string | undefined) ?? '';
    if (k.startsWith('glass') || k === 'cLens') o.castShadow = false;
  });

  // ------------------------------------------------------------ driver door (pivot on its front edge)
  const d = new GeoBatch();
  d.add(P, bevelBox(0.09, 0.56, 1.1, 0.02), { x: 0.05, y: 0.68, z: 0.56 });
  d.add('cDash', rawBox(0.03, 0.5, 1.02), { x: 0.108, y: 0.66, z: 0.56 });
  d.add('cSeatDark', bevelBox(0.07, 0.06, 0.5, 0.02), { x: 0.15, y: 0.73, z: 0.62 });
  d.add('cChrome', bevelBox(0.02, 0.03, 0.1, 0.006), { x: 0.13, y: 0.82, z: 0.3 });
  d.add('cTrim', cyl(0.075, 0.075, 0.012, 14), { x: 0.126, y: 0.5, z: 0.28, rz: H });
  d.add('cTrim', bevelBox(0.03, 0.14, 0.5, 0.01), { x: 0.135, y: 0.47, z: 0.72 });
  d.add('cChrome', bevelBox(0.02, 0.025, 0.14, 0.006), { x: -0.008, y: 0.86, z: 0.98 });
  d.add('cTrim', rawBox(0.012, 0.03, 1.08), { x: -0.006, y: 0.58, z: 0.56 });
  // window frame bars (A-pillar slope, top, rear) and what is left of the glass
  d.add(P, rawBox(0.035, 0.035, 0.62), { x: 0.085, y: 1.165, z: 0.3, rx: -0.705 });
  d.add(P, rawBox(0.035, 0.035, 0.6), { x: 0.085, y: 1.385, z: 0.82, rx: -0.025 });
  d.add(P, rawBox(0.035, 0.44, 0.035), { x: 0.085, y: 1.175, z: 1.105 });
  d.add('glassSide', sidePlate([[0.1, 0.96], [0.3, 1.1], [0.62, 1.03], [1.08, 1.2], [1.08, 0.96]], 0.006, 0.085, [], 0.001));
  d.add(P, bevelBox(0.17, 0.1, 0.07, 0.02), { x: -0.09, y: 1.02, z: 0.12 });
  d.add('cChrome', rawBox(0.14, 0.075, 0.004), { x: -0.09, y: 1.02, z: 0.158 });
  const door = d.build(mat, true);
  door.traverse((o) => {
    if (((o.userData.matKey as string | undefined) ?? '').startsWith('glass')) o.castShadow = false;
  });
  door.position.set(-0.9, 0, -0.86);
  door.rotation.y = -doorOpen;
  group.add(door);

  // ------------------------------------------------------------ glovebox lid (hinged at its bottom edge)
  const gl = new GeoBatch();
  gl.add('cDash', bevelBox(0.42, 0.17, 0.028, 0.008), { y: 0.085 });
  gl.add('cChrome', rawBox(0.07, 0.014, 0.006), { y: 0.14, z: 0.016 });
  gl.add('cTrim', rawBox(0.4, 0.15, 0.004), { y: 0.085, z: -0.016 });
  const glovebox = gl.build(mat, true);
  glovebox.position.set(0.37, 0.745, -0.6);
  group.add(glovebox);

  return {
    group, door, glovebox,
    cluster: carMats().cCluster as THREE.MeshStandardMaterial,
    eye: new THREE.Vector3(-0.37, 1.14, 0.12),
    hood: new THREE.Vector3(0.1, 1.0, -1.55),
    gloveSpot: new THREE.Vector3(0.37, 0.78, -0.5),
    seatSpot: new THREE.Vector3(0.36, 0.6, 0.0),
  };
}
