/**
 * The hangar shell: floor, walls, roof structure, clerestory windows,
 * ceiling lamps, pipes, floor markings and the overhead bridge crane.
 * Static geometry is merged per material to keep draw calls low.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { GeoBatch, box, cyl, xform } from '../parts/geo';
import { paintAspect, tileUV, worldMaterial } from './worldMaterials';
import { vabOpenings } from '../facility/layout';
import { slab, wallSlabs } from './slab';

/** Pieces [z0, z1] of a side wall between the floor-level doorways. */
function sideSegments(side: 1 | -1): Array<[number, number]> {
  const gaps = vabOpenings(side).filter((o) => o.y0 < 0.5).sort((a, b) => a.a0 - b.a0);
  const out: Array<[number, number]> = [];
  let z = -L;
  for (const g of gaps) {
    out.push([z, g.a0]);
    z = g.a1;
  }
  out.push([z, L]);
  return out;
}

/** Box colliders for the VAB side walls (with the doorway gaps; an upper door only frees its own level). */
export function sideWallColliders(): Array<{ minX: number; maxX: number; minZ: number; maxZ: number; maxY?: number }> {
  const out: Array<{ minX: number; maxX: number; minZ: number; maxZ: number; maxY?: number }> = [];
  for (const side of [-1, 1] as const) {
    const x0 = side * W - (side > 0 ? 0 : 0.4);
    const x1 = side * W + (side > 0 ? 0.4 : 0);
    const upper = vabOpenings(side).filter((o) => o.y0 >= 0.5 && o.y1 - o.y0 > 2.05).sort((p, q) => p.a0 - q.a0);
    for (const [z0, z1] of sideSegments(side)) {
      let a = z0;
      for (const o of upper) {
        if (o.a0 < z0 || o.a1 > z1) continue;
        out.push({ minX: x0, maxX: x1, minZ: a, maxZ: o.a0 });
        out.push({ minX: x0, maxX: x1, minZ: o.a0, maxZ: o.a1, maxY: o.y0 - 0.6 });
        a = o.a1;
      }
      out.push({ minX: x0, maxX: x1, minZ: a, maxZ: z1 });
    }
  }
  return out;
}

const H = CONFIG.world.hangar;
const W = H.halfWidth;
const L = H.halfLength;
const HT = H.height;

function wallPlane(w: number, h: number): THREE.BufferGeometry {
  return tileUV(new THREE.PlaneGeometry(w, h), w / 4, h / 4);
}

/** Flat quad lying on the floor. */
function floorQuad(w: number, d: number, x: number, z: number, y = 0.012): THREE.BufferGeometry {
  return xform(new THREE.PlaneGeometry(w, d), { rx: -Math.PI / 2, x, y, z });
}

function hazardStrip(b: GeoBatch, w: number, d: number, x: number, z: number): void {
  b.add('hazardFloor', tileUV(floorQuad(w, d, x, z), w / 0.9, d / 0.9));
}

/** Rectangle outline painted on the floor. */
function outline(b: GeoBatch, mat: string, x: number, z: number, w: number, d: number, t = 0.09): void {
  b.add(mat, floorQuad(w, t, x, z - d / 2));
  b.add(mat, floorQuad(w, t, x, z + d / 2));
  b.add(mat, floorQuad(t, d, x - w / 2, z));
  b.add(mat, floorQuad(t, d, x + w / 2, z));
}

function floorText(b: GeoBatch, text: string, x: number, z: number, heightM: number, color = '#e9b20a'): void {
  const a = paintAspect(text, color);
  b.add(`paint:${text}|${color}`, floorQuad(heightM * a, heightM, x, z, 0.014));
}

/** Height up to which the walls are shadow casters (above it there is only sky behind them). */
const CAST_H = 14;
const WALL_T = 0.15;

function buildShell(b: GeoBatch, cast: GeoBatch): void {
  // floor + roof
  b.add('floor', tileUV(floorQuad(W * 2, L * 2, 0, 0, 0), (W * 2) / 6, (L * 2) / 6));
  b.add('roof', xform(wallPlane(W * 2, L * 2), { rx: Math.PI / 2, y: HT }));
  // walls: thick boxes (the lower part casts shadows for the flashlight and the room lights)
  cast.add('wall', slab(-W - WALL_T, W + WALL_T, 0, CAST_H, -L - WALL_T, -L));
  b.add('wall', slab(-W - WALL_T, W + WALL_T, CAST_H, HT, -L - WALL_T, -L));
  for (const side of [-1, 1] as const) {
    const t0 = side > 0 ? W : -W - WALL_T;
    for (const g of wallSlabs('z', t0, t0 + WALL_T, -L, L, 0, CAST_H, vabOpenings(side))) cast.add('wall', g);
    b.add('wall', slab(t0, t0 + WALL_T, CAST_H, HT, -L, L));
  }
  const side = W - H.doorWidth / 2;
  for (const sx of [-1, 1]) {
    const x0 = sx > 0 ? W - side : -W;
    cast.add('wall', slab(x0, x0 + side, 0, CAST_H, L, L + WALL_T));
    b.add('wall', slab(x0, x0 + side, CAST_H, HT, L, L + WALL_T));
  }
  b.add('wall', slab(-H.doorWidth / 2, H.doorWidth / 2, H.doorHeight, HT, L, L + WALL_T));
  // door frame
  for (const sx of [-1, 1]) b.add('beamDark', xform(box(1.0, H.doorHeight, 1.6), { x: sx * (H.doorWidth / 2 + 0.5), y: H.doorHeight / 2, z: L }));
  b.add('beamDark', xform(box(H.doorWidth + 2, 1.4, 1.6), { y: H.doorHeight + 0.7, z: L }));
  b.add('craneYellow', xform(box(H.doorWidth + 2, 0.25, 1.7), { y: H.doorHeight - 0.2, z: L }));

  // painted lower wall band with a yellow line
  const band = (w: number, x: number, z: number, ry: number) => {
    b.add('wallBase', xform(box(w, 1.5, 0.16), { x, y: 0.75, z, ry }));
    b.add('yellow', xform(box(w, 0.1, 0.18), { x, y: 1.56, z, ry }));
  };
  band(W * 2, 0, -L + 0.08, 0);
  for (const side of [-1, 1] as const) {
    for (const [z0, z1] of sideSegments(side)) band(z1 - z0, side * (W - 0.08), (z0 + z1) / 2, Math.PI / 2);
  }
  for (const sx of [-1, 1]) band(side, sx * (W - side / 2), L - 0.08, 0);
}

function buildStructure(b: GeoBatch): void {
  const colZ: number[] = [];
  for (let z = -42; z <= 42; z += 12) colZ.push(z);
  for (const z of colZ) {
    // columns
    for (const sx of [-1, 1]) {
      b.add('beam', xform(box(0.9, HT, 0.3), { x: sx * (W - 0.5), y: HT / 2, z }));
      b.add('beam', xform(box(0.3, HT, 1.0), { x: sx * (W - 0.5), y: HT / 2, z }));
      // crane rail bracket
      b.add('beam', xform(box(2.6, 0.6, 0.8), { x: sx * (W - 1.8), y: 46.6, z }));
      b.add('beam', xform(box(0.3, 3, 0.3), { x: sx * (W - 2.4), y: 45.2, z, rz: sx * 0.6 }));
    }
    // roof truss
    const yTop = HT - 0.6;
    const yBot = HT - 4.2;
    b.add('beam', xform(box(W * 2, 0.5, 0.5), { y: yTop, z }));
    b.add('beam', xform(box(W * 2, 0.4, 0.4), { y: yBot, z }));
    const bays = 10;
    const bw = (W * 2) / bays;
    for (let i = 0; i <= bays; i++) {
      const x = -W + i * bw;
      b.add('beam', xform(box(0.24, yTop - yBot, 0.24), { x, y: (yTop + yBot) / 2, z }));
      if (i < bays) {
        const dir = i % 2 === 0 ? 1 : -1;
        const len = Math.hypot(bw, yTop - yBot);
        b.add('beam', xform(box(0.2, len, 0.2), { x: x + bw / 2, y: (yTop + yBot) / 2, z, rz: dir * Math.atan2(bw, yTop - yBot) }));
      }
    }
  }
  // purlins along the length
  for (let x = -24; x <= 24; x += 12) b.add('beam', xform(box(0.3, 0.3, L * 2), { x, y: HT - 0.25 }));
  // crane rails
  for (const sx of [-1, 1]) b.add('craneYellow', xform(box(0.5, 0.7, L * 2 - 2), { x: sx * (W - 2.6), y: 47.2 }));
}

function buildLampsAndWindows(b: GeoBatch): void {
  // warm overhead lamps
  for (const x of [-18, -6, 6, 18]) {
    for (let z = -36; z <= 36; z += 12) {
      b.add('beamDark', xform(box(3.4, 0.3, 1.5), { x, y: HT - 6.0, z }));
      b.add('lampGlow', xform(box(3.0, 0.06, 1.1), { x, y: HT - 6.18, z }));
      for (const dx of [-1.4, 1.4]) b.add('beamDark', xform(cyl(0.03, 0.03, 1.9, 6), { x: x + dx, y: HT - 4.95, z }));
    }
  }
  // clerestory windows high on both side walls
  for (const sx of [-1, 1]) {
    for (let z = -36; z <= 36; z += 12) {
      b.add('window', xform(new THREE.PlaneGeometry(9, 7), { ry: sx * -Math.PI / 2, x: sx * (W - 0.2), y: 37, z }));
      b.add('beamDark', xform(box(0.2, 7.4, 9.4), { x: sx * (W - 0.02), y: 37, z }));
      for (const dz of [-3, 0, 3]) b.add('beamDark', xform(box(0.14, 7, 0.14), { x: sx * (W - 0.26), y: 37, z: z + dz }));
      b.add('beamDark', xform(box(0.14, 0.14, 9), { x: sx * (W - 0.26), y: 37, z }));
    }
  }
}

function buildServices(b: GeoBatch): void {
  // pipe run on the left wall
  const mats = ['yellow', 'blue', 'steel'];
  mats.forEach((m, i) => {
    b.add(m, xform(cyl(0.16, 0.16, L * 2 - 4, 14), { rx: Math.PI / 2, x: -W + 0.75, y: 6.6 + i * 0.5 }));
  });
  for (let z = -42; z <= 42; z += 6) b.add('beamDark', xform(box(0.7, 1.7, 0.12), { x: -W + 0.5, y: 7.1, z }));
  // cable tray on the right wall
  b.add('beamDark', xform(box(0.8, 0.14, L * 2 - 4), { x: W - 0.9, y: 6.4 }));
  b.add('beamDark', xform(box(0.06, 0.3, L * 2 - 4), { x: W - 1.3, y: 6.5 }));
  for (let z = -42; z <= 42; z += 6) b.add('beam', xform(box(0.9, 0.1, 0.1), { x: W - 0.85, y: 6.3, z }));
  b.add('black', xform(cyl(0.07, 0.07, L * 2 - 4, 8), { rx: Math.PI / 2, x: W - 0.8, y: 6.55 }));
  b.add('blue', xform(cyl(0.05, 0.05, L * 2 - 4, 8), { rx: Math.PI / 2, x: W - 1.0, y: 6.53 }));
  // ventilation ducts on the back wall
  for (const sx of [-1, 1]) {
    b.add('aluminum', xform(cyl(0.9, 0.9, 42, 20), { x: sx * 24.5, y: 21, z: -L + 1.2 }));
    for (let y = 6; y < 42; y += 6) b.add('steel', xform(cyl(0.94, 0.94, 0.16, 20), { x: sx * 24.5, y, z: -L + 1.2 }));
  }
  b.add('aluminum', xform(cyl(0.9, 0.9, 49, 20), { rz: Math.PI / 2, y: 42, z: -L + 1.2 }));
  for (let x = -18; x <= 18; x += 6) b.add('beamDark', xform(box(1.6, 0.9, 0.3), { x, y: 41.6, z: -L + 2.05 }));
}

function buildMarkings(b: GeoBatch): void {
  const m = CONFIG.world.mount;
  // hazard frame around the launch mount
  const f = m.size / 2 + 1.3;
  hazardStrip(b, f * 2 + 0.7, 0.7, m.x, m.z - f);
  hazardStrip(b, f * 2 + 0.7, 0.7, m.x, m.z + f);
  hazardStrip(b, 0.7, f * 2 - 0.7, m.x - f, m.z);
  hazardStrip(b, 0.7, f * 2 - 0.7, m.x + f, m.z);
  floorText(b, 'ASSEMBLY MOUNT', m.x, m.z + f + 1.1, 0.7);
  // elevator bay
  const e = CONFIG.world.elevator;
  outline(b, 'lineYellow', e.x, e.z, e.width + 0.6, e.depth + 0.6, 0.14);
  floorText(b, 'LIFT', e.x, e.z + e.depth / 2 + 1.0, 0.6);
  // delivery pads
  const p = CONFIG.world.pads;
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < p.cols; c++) {
      const x = p.x0 + c * p.dx;
      const z = p.z0 + r * p.dz;
      outline(b, 'lineYellow', x, z, 4.7, 4.7);
      floorText(b, `${String.fromCharCode(65 + c)}${r + 1}`, x - 1.75, z + 1.95, 0.42);
    }
  }
  floorText(b, 'PARTS DELIVERY', p.x0 + p.dx, p.z0 + p.rows * p.dz - 1.2, 0.9);
  // walk lanes from the door towards the mount
  for (const x of [-3.4, 3.4]) b.add('lineWhite', floorQuad(0.12, 46, x, 20));
  for (let z = 42; z > -2; z -= 4) b.add('lineWhite', floorQuad(0.5, 1.6, 0, z));
  b.add('lineBlue', floorQuad(0.14, 30, 9.2, 21));
  // door threshold
  hazardStrip(b, H.doorWidth, 0.9, 0, L - 0.8);
  // terminal pad
  const t = CONFIG.world.terminal;
  outline(b, 'lineBlue', t.x, t.z + 0.4, 3.4, 3.2, 0.1);
  floorText(b, 'PARTS TERMINAL', t.x, t.z + 2.6, 0.42, '#3f7fb5');
}

function buildWallText(b: GeoBatch): void {
  const big = (text: string, heightM: number, t: { x: number; y: number; z: number; ry: number }, color = '#41576b') => {
    const a = paintAspect(text, color);
    b.add(`paint:${text}|${color}`, xform(new THREE.PlaneGeometry(heightM * a, heightM), t));
  };
  big('ASSEMBLY BAY 2', 4.2, { x: -W + 0.12, y: 24, z: 6, ry: Math.PI / 2 });
  big('PARTS DELIVERY', 3.4, { x: W - 0.12, y: 20, z: -15, ry: -Math.PI / 2 });
  big('SAFETY FIRST  -  CHECK YOUR STAGING', 1.5, { x: -W + 0.12, y: 16.5, z: 6, ry: Math.PI / 2 }, '#b3261e');
  big('VEHICLE STATUS', 1.8, { x: 0, y: CONFIG.world.wallDisplay.y + CONFIG.world.wallDisplay.height / 2 + 2.2, z: -L + 0.12, ry: 0 });
}

/** Overhead bridge crane. The bridge runs along Z, the trolley along X. */
export class Crane {
  readonly group = new THREE.Group();
  private bridge = new THREE.Group();
  private trolley = new THREE.Group();
  private cable: THREE.Mesh;
  private hook = new THREE.Group();
  private target = new THREE.Vector3(18, 0, -10);
  /** Story: the player drives the crane from the booth (no automatic moves). */
  manual = false;
  private swing = new THREE.Vector3();
  private dirTmp = new THREE.Vector3();
  private qTmp = new THREE.Quaternion();
  hookY = 40;
  private hookTarget = 40;
  readonly railY = 47.2;

  constructor() {
    const b = new GeoBatch();
    const span = (W - 2.6) * 2;
    for (const dz of [-1.1, 1.1]) b.add('craneYellow', xform(box(span + 1, 1.5, 0.6), { y: 0.9, z: dz }));
    for (const sx of [-1, 1]) {
      b.add('beamDark', xform(box(1.2, 1.0, 4.2), { x: (sx * span) / 2, y: 0.6 }));
      b.add('beacon', xform(cyl(0.16, 0.16, 0.24, 10), { x: (sx * span) / 2, y: -0.05, z: 1.6 }));
    }
    b.add('hazard', tileUV(xform(box(span, 0.3, 0.05), { y: 0.35, z: 1.43 }), 30, 1));
    this.bridge.add(b.build(worldMaterial, false));
    this.bridge.position.y = this.railY;

    const t = new GeoBatch();
    t.add('beamDark', xform(box(2.4, 0.9, 2.9), { y: 1.9 }));
    t.add('craneYellow', xform(cyl(0.45, 0.45, 1.6, 16), { rz: Math.PI / 2, y: 1.4 }));
    t.add('beamDark', xform(box(1.0, 0.5, 1.0), { y: 0.9 }));
    this.trolley.add(t.build(worldMaterial, false));
    this.bridge.add(this.trolley);

    this.cable = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 6).translate(0, -0.5, 0), worldMaterial('rubber'));
    this.trolley.add(this.cable);
    this.cable.position.y = 0.9;

    const h = new GeoBatch();
    h.add('craneYellow', xform(box(0.7, 0.6, 0.4), { y: 0.3 }));
    h.add('steel', xform(new THREE.TorusGeometry(0.2, 0.05, 8, 16, Math.PI * 1.4), { y: -0.15, rz: -0.3 }));
    this.hook.add(h.build(worldMaterial, false));
    this.trolley.add(this.hook);

    this.group.add(this.bridge);
    this.bridge.position.z = this.target.z;
    this.trolley.position.x = this.target.x;
    this.applyHook();
  }

  /** Send the hook towards a spot above the floor. */
  moveTo(x: number, z: number, hookY: number): void {
    this.target.set(x, 0, z);
    this.hookTarget = hookY;
  }

  /** Raise the hook back up (after a delivery). */
  retract(): void {
    this.hookTarget = 40;
  }

  private applyHook(): void {
    const local = this.hookY - this.railY;
    this.hook.position.set(this.swing.x, local, this.swing.z);
    // the cable runs from the trolley (y 0.9) to the top of the hook block
    const d = this.dirTmp.set(this.swing.x, local + 0.6 - 0.9, this.swing.z);
    const len = Math.max(0.1, d.length());
    this.cable.scale.y = len;
    this.cable.quaternion.copy(this.qTmp.setFromUnitVectors(new THREE.Vector3(0, -1, 0), d.normalize()));
  }

  /** Manual control: trolley x, bridge z, hook height, swing offset of the hook (m). */
  setManual(x: number, z: number, hookY: number, swingX: number, swingZ: number, hookYaw = 0): void {
    this.manual = true;
    this.trolley.position.x = x;
    this.bridge.position.z = z;
    this.hookY = hookY;
    this.swing.set(swingX, 0, swingZ);
    this.hook.rotation.y = hookYaw;
    this.target.set(x, 0, z);
    this.hookTarget = hookY;
    this.applyHook();
  }

  get trolleyX(): number {
    return this.trolley.position.x;
  }

  get bridgeZ(): number {
    return this.bridge.position.z;
  }

  /** The trolley object (the hook camera hangs under it). */
  get trolleyObject(): THREE.Object3D {
    return this.trolley;
  }

  update(dt: number): void {
    if (this.manual) return;
    const k = 1 - Math.exp(-5 * dt);
    this.bridge.position.z += (this.target.z - this.bridge.position.z) * k;
    this.trolley.position.x += (this.target.x - this.trolley.position.x) * k;
    this.hookY += (this.hookTarget - this.hookY) * (1 - Math.exp(-6 * dt));
    this.applyHook();
  }

  /** World position of the hook. */
  hookWorld(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.trolley.position.x + this.swing.x, this.hookY, this.bridge.position.z + this.swing.z);
  }
}

/** Two sliding door leaves outside the door frame. They stand partly open while building. */
export class HangarDoors {
  readonly group = new THREE.Group();
  private leaves: THREE.Group[] = [];
  /** 0 = building position (gap of CONFIG.world.doorGap), 1 = fully open. */
  open = 0;
  /** Story: the doors are shut (no power, storm outside) until the rollout. */
  shut = false;

  constructor() {
    const half = H.doorWidth / 2;
    for (const sx of [-1, 1]) {
      const b = new GeoBatch();
      b.add('wall', tileUV(xform(box(half, H.doorHeight, 0.5), { y: H.doorHeight / 2 }), half / 4, H.doorHeight / 4));
      b.add('wallBase', xform(box(half + 0.04, 2.2, 0.56), { y: 1.1 }));
      b.add('yellow', xform(box(half + 0.04, 0.14, 0.58), { y: 2.3 }));
      for (let i = 0; i <= 4; i++) b.add('beamDark', xform(box(0.5, H.doorHeight, 0.62), { x: -half / 2 + (half * i) / 4, y: H.doorHeight / 2 }));
      for (const y of [0.3, H.doorHeight / 3, (H.doorHeight * 2) / 3, H.doorHeight - 0.3]) b.add('beamDark', xform(box(half, 0.5, 0.62), { y }));
      b.add('hazard', tileUV(xform(box(0.5, H.doorHeight, 0.66), { x: (-sx * half) / 2, y: H.doorHeight / 2 }), 1, 30));
      const leaf = b.build(worldMaterial, true);
      leaf.position.z = L + 1.15;
      this.leaves.push(leaf);
      this.group.add(leaf);
    }
    // top rail the leaves hang from, reaching past the building on both sides
    const rail = new GeoBatch();
    rail.add('beamDark', xform(box(H.doorWidth * 2 + 4, 0.9, 0.9), { y: H.doorHeight + 0.2, z: L + 1.15 }));
    for (const sx of [-1, 1]) rail.add('beam', xform(box(0.8, H.doorHeight + 0.6, 0.8), { x: sx * (H.doorWidth + 1.6), y: (H.doorHeight + 0.6) / 2, z: L + 1.15 }));
    this.group.add(rail.build(worldMaterial, false));
    this.set(0);
  }

  set(open: number): void {
    this.open = Math.min(1, Math.max(0, open));
    const half = H.doorWidth / 2;
    const base = this.shut ? 0 : CONFIG.world.doorGap;
    const gap = base + (H.doorWidth - base) * this.open;
    this.leaves[0].position.x = -(gap / 2 + half / 2);
    this.leaves[1].position.x = gap / 2 + half / 2;
  }
}

export interface Hangar {
  group: THREE.Group;
  crane: Crane;
  doors: HangarDoors;
}

export function buildHangar(): Hangar {
  const group = new THREE.Group();
  group.name = 'hangar';

  // big surfaces receive shadows; only the lower walls cast (the roof would shade everything)
  const shell = new GeoBatch();
  const shellCast = new GeoBatch();
  buildShell(shell, shellCast);
  const shellGroup = shell.build(worldMaterial, false);
  shellGroup.traverse((o) => (o.receiveShadow = true));
  group.add(shellGroup, shellCast.build(worldMaterial, true));

  const marks = new GeoBatch();
  buildMarkings(marks);
  buildWallText(marks);
  const marksGroup = marks.build(worldMaterial, false);
  marksGroup.traverse((o) => (o.receiveShadow = true));
  group.add(marksGroup);

  const structure = new GeoBatch();
  buildStructure(structure);
  buildLampsAndWindows(structure);
  buildServices(structure);
  const sGroup = structure.build(worldMaterial, false);
  sGroup.traverse((o) => (o.receiveShadow = true));
  group.add(sGroup);

  const crane = new Crane();
  group.add(crane.group);
  const doors = new HangarDoors();
  group.add(doors.group);
  return { group, crane, doors };
}

export const HANGAR_BOUNDS = { W, L, HT };
