/**
 * The four facility rooms around the VAB: geometry, sliding doors, room
 * lights, emergency lighting, cart rails and colliders. Purely physical:
 * the story logic (power, carts, pickups) lives in facilityStory.ts.
 *
 * No lights are created here: every room is a zone (zones.ts) whose practical
 * lights are driven by the light rig. This file only builds the fixtures
 * (emissive panels / strips whose glow follows the zone's power) and thick,
 * shadow-casting walls.
 */
import * as THREE from 'three';
import { mergeStatic } from '../world/merge';
import { GeoBatch, box, cyl, xform } from '../parts/geo';
import { boxAt, type BoxCollider } from '../world/colliders';
import { LIB } from '../world/materials';
import { paintAspect, tileUV, worldMaterial } from '../world/worldMaterials';
import { DOOR_W, POWER_ROOM, ROOM_LIST, ROOM_SIDE_DOORS, SHARED_WALL, VAB_HALF_W, WORKBENCH, type RoomDef, type RoomId } from './layout';
import { slab, wallSlabs } from '../world/slab';
import { zoneGlow } from './zones';
import { workbenchModel } from '../kit/benches';

export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const local: Record<string, THREE.Material> = {};
function mat(key: string): THREE.Material {
  if (local[key]) return local[key];
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  let m: THREE.Material | undefined;
  switch (key) {
    case 'emergency': m = std({ color: 0x200000, emissive: 0xff1a0a, emissiveIntensity: 2.6, roughness: 0.6 }); break;
    case 'exitSign': m = std({ color: 0x002000, emissive: 0x30ff70, emissiveIntensity: 0.9, roughness: 0.6 }); break;
    case 'labWhite': m = LIB().enamelGrime; break;
    case 'bunkerWall': m = LIB().concrete; break;
    case 'genYellow': m = LIB().safetyYellow; break;
    case 'genDark': m = LIB().graphite; break;
    case 'rail': m = LIB().brushedSteel; break;
    case 'panelGrey': m = LIB().paintGray; break;
    case 'dewar': m = LIB().brushedSteel; break;
    case 'redCan': m = LIB().emergencyRed; break;
    default: return worldMaterial(key);
  }
  local[key] = m;
  return m;
}

/** Wall plane facing the given direction. dir: '+x' | '-x' | '+z' | '-z'. */
function wall(w: number, h: number, x: number, y: number, z: number, dir: '+x' | '-x' | '+z' | '-z'): THREE.BufferGeometry {
  const ry = dir === '+z' ? 0 : dir === '-z' ? Math.PI : dir === '+x' ? Math.PI / 2 : -Math.PI / 2;
  return xform(tileUV(new THREE.PlaneGeometry(w, h), w / 4, h / 4), { ry, x, y, z });
}

function rawBoxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d);
}

function floorQuad(w: number, d: number, x: number, z: number, y = 0.006): THREE.BufferGeometry {
  return xform(tileUV(new THREE.PlaneGeometry(w, d), w / 6, d / 6), { rx: -Math.PI / 2, x, y, z });
}

/** A sliding door in a VAB side wall. */
export class SlidingDoor {
  readonly group = new THREE.Group();
  open = 0;
  target = 0;
  private lamp: THREE.Mesh;
  private moving = false;
  onMove: ((moving: boolean) => void) | null = null;

  constructor(readonly room: RoomDef) {
    const H = room.doorH;
    const b = new GeoBatch();
    b.add('beamDark', box(0.22, H, DOOR_W));
    b.add('hazard', tileUV(box(0.24, 0.35, DOOR_W), 8, 1), { y: -H / 2 + 0.4 });
    for (let i = -1; i <= 1; i++) b.add('wallBase', box(0.24, H - 0.6, 0.06), { z: i * 1.2, y: 0.1 });
    for (let y = 1; y < H - 1; y += 2.2) b.add('beam', box(0.25, 0.12, DOOR_W - 0.1), { y: -H / 2 + y });
    const leaf = b.build(mat, true);
    this.group.add(leaf);
    const wx = room.side * VAB_HALF_W + room.side * 0.18;
    this.group.position.set(wx, H / 2, room.doorZ);
    // status lamp beside the door (hangar side)
    this.lamp = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.3, 0.3), mat('emergency'));
    this.lamp.position.set(room.side * (VAB_HALF_W - 0.1), 2.2, room.doorZ + DOOR_W / 2 + 0.7);
  }

  get lampMesh(): THREE.Mesh {
    return this.lamp;
  }

  setLamp(m: THREE.Material): void {
    if (this.lamp.material !== m) this.lamp.material = m;
  }

  update(dt: number): void {
    const before = this.open;
    const sp = 0.45;
    if (this.open < this.target) this.open = Math.min(this.target, this.open + dt * sp);
    else if (this.open > this.target) this.open = Math.max(this.target, this.open - dt * sp);
    const k = this.open * this.open * (3 - 2 * this.open);
    this.group.position.z = this.room.doorZ + k * (DOOR_W - 0.2);
    const moving = this.open !== before;
    if (moving !== this.moving) {
      this.moving = moving;
      this.onMove?.(moving);
    }
  }

  /** Walkable passage through the doorway (only while open). */
  passage(r: number): Rect | null {
    if (this.open < 0.85) return null;
    const x = this.room.side * VAB_HALF_W;
    return { minX: x - 1.6, maxX: x + 1.6, minZ: this.room.doorZ - DOOR_W / 2 + r + 0.1, maxZ: this.room.doorZ + DOOR_W / 2 - r - 0.1 };
  }
}

/** The rail cart of a room: a flat bed that rolls between the room and the VAB bay. */
export class RailCart {
  readonly group = new THREE.Group();
  x: number;

  constructor(readonly room: RoomDef) {
    const b = new GeoBatch();
    b.add('grating', box(2.8, 0.18, 2.8), { y: 0.42 });
    b.add('craneYellow', box(2.9, 0.12, 0.14), { y: 0.5, z: 1.4 });
    b.add('craneYellow', box(2.9, 0.12, 0.14), { y: 0.5, z: -1.4 });
    b.add('beamDark', box(2.4, 0.22, 2.3), { y: 0.25 });
    for (const sx of [-1, 1]) for (const sz of [-0.7, 0.7]) b.add('steel', cyl(0.17, 0.17, 0.12, 12), { x: sx * 1.0, y: 0.18, z: sz, rx: Math.PI / 2 });
    b.add('beacon', cyl(0.07, 0.07, 0.12, 8), { x: 1.25, y: 0.62, z: 1.25 });
    this.group.add(b.build(mat, true));
    this.x = room.cart!.homeX;
    this.group.position.set(this.x, 0, room.doorZ);
  }

  /** Top surface height of the bed. */
  static readonly bedY = 0.51;
}

export class FacilityRooms {
  readonly group = new THREE.Group();
  readonly colliders: BoxCollider[] = [];
  readonly doors: Partial<Record<RoomId, SlidingDoor>> = {};
  readonly carts: Partial<Record<RoomId, RailCart>> = {};
  /** Room interiors (hidden when the player cannot see into the room). */
  readonly interiors: Partial<Record<RoomId, THREE.Group>> = {};
  /** Things the story wires up (generator, panel, battery bank). */
  readonly anchors: Record<string, THREE.Object3D> = {};
  /** Meshes footsteps treat as metal (rails, grating). */
  readonly metalMeshes: THREE.Object3D[] = [];
  /** Room shells (walls, ceilings): always drawn, merged by material. */
  private shells = new THREE.Group();

  constructor() {
    for (const r of ROOM_LIST) this.buildRoom(r);
    this.buildVabEmergency();
    this.buildWorkbench();
    mergeStatic(this.shells);
    this.group.add(this.shells);
  }

  /** Doorways in a VAB side wall (z centres), for cutting the hangar walls. */
  static doorsOnSide(side: 1 | -1): number[] {
    return ROOM_LIST.filter((r) => r.side === side).map((r) => r.doorZ);
  }

  private buildRoom(r: RoomDef): void {
    const b = new GeoBatch();
    const w = r.x1 - r.x0;
    const d = r.z1 - r.z0;
    const cx = (r.x0 + r.x1) / 2;
    const cz = (r.z0 + r.z1) / 2;
    const wallMat = r.id === 'bunker' ? 'bunkerWall' : r.id === 'lab' ? 'labWhite' : 'wall';
    const floor = r.id === 'lab' ? 'floor' : r.id === 'bunker' ? 'padConcrete' : 'floor';
    b.add(floor, floorQuad(w, d, cx, cz));
    // thick walls + ceiling (shadow casters; `shell` goes into the interior group)
    const T = 0.15;
    const shell = new GeoBatch();
    const side = ROOM_SIDE_DOORS[r.id] ?? [];
    const ops = (wl: string) => side.filter((o) => o.wall === wl).map((o) => ({ a0: o.a0, a1: o.a1, y0: 0, y1: o.y1 }));
    shell.add(wallMat, slab(r.x0 - T, r.x1 + T, r.h, r.h + T, r.z0 - T, r.z1 + T));
    const farX = r.side > 0 ? r.x1 : r.x0;
    const f0 = r.side > 0 ? r.x1 : r.x0 - T;
    for (const g of wallSlabs('z', f0, f0 + T, r.z0 - T, r.z1 + T, 0, r.h, ops(r.side > 0 ? 'x1' : 'x0'))) shell.add(wallMat, g);
    for (const g of wallSlabs('x', r.z0 - T, r.z0, r.x0, r.x1, 0, r.h, ops('z0'))) shell.add(wallMat, g);
    for (const g of wallSlabs('x', r.z1, r.z1 + T, r.x0, r.x1, 0, r.h, ops('z1'))) shell.add(wallMat, g);
    // room half of the wall shared with the VAB, with the cargo doorway
    const sx = r.side * (VAB_HALF_W + SHARED_WALL);
    const s0 = r.side > 0 ? VAB_HALF_W + T : -VAB_HALF_W - SHARED_WALL;
    const cargo = [{ a0: r.doorZ - DOOR_W / 2, a1: r.doorZ + DOOR_W / 2, y0: 0, y1: r.doorH }];
    for (const g of wallSlabs('z', s0, s0 + T, r.z0, r.z1, 0, r.h, cargo)) shell.add(wallMat, g);
    // skirting band
    for (const [z, len] of [[r.z0 + 0.06, w], [r.z1 - 0.06, w]] as const) b.add('wallBase', box(len, 0.9, 0.1), { x: cx, y: 0.45, z });
    b.add('wallBase', box(0.1, 0.9, d), { x: farX - r.side * 0.06, y: 0.45, z: cz });

    // fixtures: ceiling light housings with panels that glow with the circuit, emergency strip, exit sign
    const fx = new GeoBatch();
    const low = r.h < 6;
    for (let i = 0; i < 2; i++) {
      const pz = r.z0 + d * (0.3 + 0.4 * i);
      const pw = Math.min(5, w * 0.4);
      b.add('beamDark', box(pw + 0.3, 0.14, 0.9), { x: cx, y: r.h - 0.08, z: pz });
      if (!low) for (const dx of [-pw / 2, pw / 2]) b.add('beamDark', cyl(0.02, 0.02, 0.5, 6), { x: cx + dx, y: r.h - 0.25, z: pz });
      fx.add('panel', rawBoxGeo(pw, 0.05, 0.6), { x: cx, y: r.h - (low ? 0.17 : 0.52), z: pz });
      if (!low) b.add('beamDark', box(pw + 0.2, 0.08, 0.8), { x: cx, y: r.h - 0.46, z: pz });
    }
    fx.add('strip', rawBoxGeo(0.06, 0.08, 1.4), { x: sx - r.side * 0.04, y: r.doorH + 0.3, z: r.doorZ });
    if (r.id === 'lab') fx.add('window', rawBoxGeo(7, 1.3, 0.06), { x: 39, y: 9.9, z: r.z0 + 0.03 });
    if (r.id === 'warehouse') fx.add('window', rawBoxGeo(7, 1.3, 0.06), { x: -40, y: 10, z: r.z0 + 0.03 });
    const fixtures = fx.build((k) => (k === 'panel' ? zoneGlow(r.id, 0xfff2dd, 2.6, 'lit') : k === 'strip' ? zoneGlow(r.id, 0xff1a0a, 3, 'dark') : zoneGlow(r.id, 0x7fe0b4, 1.3, 'always')), false);
    b.add('exitSign', box(0.05, 0.25, 0.6), { x: sx - r.side * 0.04, y: r.doorH + 0.65, z: r.doorZ });

    // walls as colliders (thin boxes just outside the interior), split around the personnel doors
    const t = 0.3;
    const cut = (wl: string, lo: number, hi: number): Array<[number, number]> => {
      const out: Array<[number, number]> = [];
      let a0 = lo;
      for (const o of side.filter((q) => q.wall === wl).sort((p, q) => p.a0 - q.a0)) {
        out.push([a0, o.a0]);
        a0 = o.a1;
      }
      out.push([a0, hi]);
      return out;
    };
    for (const [a0, a1] of cut('z0', r.x0 - t, r.x1 + t)) this.colliders.push({ minX: a0, maxX: a1, minZ: r.z0 - t, maxZ: r.z0 });
    for (const [a0, a1] of cut('z1', r.x0 - t, r.x1 + t)) this.colliders.push({ minX: a0, maxX: a1, minZ: r.z1, maxZ: r.z1 + t });
    for (const [a0, a1] of cut(r.side > 0 ? 'x1' : 'x0', r.z0, r.z1)) {
      this.colliders.push(r.side > 0 ? { minX: r.x1, maxX: r.x1 + t, minZ: a0, maxZ: a1 } : { minX: r.x0 - t, maxX: r.x0, minZ: a0, maxZ: a1 });
    }

    // hangar side: door frame, sign, hazard stripes on the floor (always visible)
    const interior = b;
    const hb = new GeoBatch();
    const hx = r.side * (VAB_HALF_W - 0.05);
    const hw = r.side > 0 ? '-x' : '+x';
    for (const dz of [-1, 1]) hb.add('beamDark', box(0.5, r.doorH + 0.3, 0.4), { x: hx - r.side * 0.2, y: (r.doorH + 0.3) / 2, z: r.doorZ + dz * (DOOR_W / 2 + 0.2) });
    hb.add('beamDark', box(0.5, 0.4, DOOR_W + 0.8), { x: hx - r.side * 0.2, y: r.doorH + 0.2, z: r.doorZ });
    hb.add('craneYellow', box(0.52, 0.12, DOOR_W + 0.8), { x: hx - r.side * 0.2, y: r.doorH + 0.02, z: r.doorZ });
    const a = paintAspect(r.name, '#c8ccd0');
    hb.add(`paint:${r.name}|#c8ccd0`, wall(0.7 * a, 0.7, hx - r.side * 0.46, r.doorH + 1.1, r.doorZ, hw));
    hb.add('hazardFloor', tileUV(floorQuad(2.0, DOOR_W, r.side * (VAB_HALF_W - 1.0), r.doorZ, 0.014), 2.2, 4.8));
    const hg = hb.build(mat, false);
    hg.traverse((o) => (o.receiveShadow = true));
    this.group.add(hg);
    void interior;

    const door = r.circuit ? new SlidingDoor(r) : null;
    if (door) {
      this.doors[r.id] = door;
      this.group.add(door.group, door.lampMesh);
    } else {
      // Power Room: the door was forced open and is stuck half way
      const leaf = new GeoBatch();
      leaf.add('beamDark', box(0.22, r.doorH, DOOR_W));
      leaf.add('hazard', tileUV(box(0.24, 0.35, DOOR_W), 8, 1), { y: -r.doorH / 2 + 0.4 });
      const lg = leaf.build(mat, true);
      lg.position.set(r.side * (VAB_HALF_W + 0.18), r.doorH / 2, r.doorZ + DOOR_W * 0.72);
      this.group.add(lg);
    }

    // cart rails from the room into the VAB
    if (r.cart) {
      const x0 = Math.min(r.cart.homeX, r.cart.bayX) - 2;
      const x1 = Math.max(r.cart.homeX, r.cart.bayX) + 2;
      const rails = new GeoBatch();
      for (const dz of [-0.7, 0.7]) rails.add('rail', box(x1 - x0, 0.06, 0.12), { x: (x0 + x1) / 2, y: 0.03, z: r.doorZ + dz });
      for (let x = x0; x <= x1; x += 1.2) rails.add('genDark', box(0.18, 0.025, 1.8), { x, y: 0.012, z: r.doorZ });
      const rg = rails.build(mat, false);
      rg.traverse((o) => (o.receiveShadow = true));
      this.group.add(rg);
      this.metalMeshes.push(rg);
      const cart = new RailCart(r);
      this.carts[r.id] = cart;
      this.group.add(cart.group);
    }

    this.buildProps(r, b);
    const g = b.build(mat, true);
    // the shell (walls, ceiling) always renders and casts shadows; only the furnishing is culled with the room
    this.shells.add(shell.build(mat, true));
    g.add(...fixtures.children);
    mergeStatic(g, new Set(Object.values(this.anchors)));
    this.group.add(g);
    this.interiors[r.id] = g;
  }

  /** Can the player see into this room (inside it, or near its open doorway)? */
  roomVisible(r: RoomDef, px: number, pz: number): boolean {
    if (px > r.x0 - 0.5 && px < r.x1 + 0.5 && pz > r.z0 - 0.5 && pz < r.z1 + 0.5) return true;
    const door = this.doors[r.id];
    const open = door ? door.open > 0.02 : true;
    return open && Math.hypot(px - r.side * VAB_HALF_W, pz - r.doorZ) < 70;
  }

  private solid(x: number, z: number, w: number, d: number, maxY?: number): void {
    this.colliders.push(boxAt(x, z, w, d, maxY));
  }

  private rack(b: GeoBatch, x: number, z: number, len: number, alongZ: boolean, levels: number, h: number): void {
    const depth = 1.1;
    const n = Math.max(2, Math.round(len / 2.6) + 1);
    for (let i = 0; i < n; i++) {
      const o = -len / 2 + (len * i) / (n - 1);
      for (const s of [-1, 1]) {
        const px = alongZ ? x + s * depth / 2 : x + o;
        const pz = alongZ ? z + o : z + s * depth / 2;
        b.add('beamDark', box(0.1, h, 0.1), { x: px, y: h / 2, z: pz });
      }
    }
    for (let l = 1; l <= levels; l++) {
      const y = (h / (levels + 0.3)) * l;
      for (const s of [-1, 1]) {
        b.add('craneYellow', box(alongZ ? 0.1 : len, 0.12, alongZ ? len : 0.1), { x: alongZ ? x + s * depth / 2 : x, y, z: alongZ ? z : z + s * depth / 2 });
      }
      b.add('grating', box(alongZ ? depth : len, 0.04, alongZ ? len : depth), { x, y: y + 0.06, z });
    }
    this.solid(x, z, alongZ ? depth + 0.2 : len + 0.2, alongZ ? len + 0.2 : depth + 0.2);
  }

  private crate(b: GeoBatch, x: number, z: number, s: number, m = 'crateWood', y = 0, ry = 0): void {
    b.add(m, box(s, s, s), { x, y: y + s / 2, z, ry });
    if (y === 0) this.solid(x, z, s + 0.1, s + 0.1, s);
  }

  private barrel(b: GeoBatch, x: number, z: number, m = 'blue'): void {
    b.add(m, cyl(0.3, 0.3, 0.9, 14), { x, y: 0.45, z });
    b.add('steel', cyl(0.31, 0.31, 0.05, 14), { x, y: 0.62, z });
    this.colliders.push(boxAt(x, z, 0.62, 0.62, 0.9));
  }

  private buildProps(r: RoomDef, b: GeoBatch): void {
    if (r.id === 'warehouse') {
      this.rack(b, -48.9, -24, 20, true, 3, 5.6);
      this.rack(b, -40, -34.9, 12, false, 2, 4.2);
      this.crate(b, -33, -33.5, 1.4);
      this.crate(b, -33, -33.5, 1.0, 'crateWood', 1.4, 0.3);
      this.crate(b, -35, -34.5, 1.2, 'crateBlue');
      this.crate(b, -33.5, -14.0, 1.3, 'crateGrey');
      this.crate(b, -46, -13.5, 1.2);
      for (const [x, z] of [[-31.2, -16], [-31.2, -17], [-32, -16.5]] as const) this.barrel(b, x, z);
      // pallets on the racks
      for (let i = 0; i < 6; i++) b.add('crateWood', box(0.9, 0.7, 1.0), { x: -48.9, y: 1.95 + (i % 2) * 1.75, z: -32 + i * 3 });
    } else if (r.id === 'lab') {
      // benches along the walls
      for (const z of [-10.2, 10.2]) {
        b.add('labWhite', box(10, 0.9, 1.0), { x: 39, y: 0.45, z });
        b.add('steel', box(10.1, 0.05, 1.05), { x: 39, y: 0.92, z });
        this.solid(39, z, 10.2, 1.2, 0.95);
        for (let i = 0; i < 4; i++) b.add('black', box(0.6, 0.4, 0.06), { x: 35.5 + i * 2.4, y: 1.15, z: z + (z < 0 ? -0.3 : 0.3) });
      }
      // test stand frame by the far wall
      for (const dz of [-1.71, 1.71]) for (const dx of [-1.31, 1.31]) b.add('beamDark', box(0.18, 5.2, 0.18), { x: 45.6 + dx, y: 2.6, z: 5 + dz });
      b.add('craneYellow', box(2.8, 0.2, 3.6), { x: 45.6, y: 5.3, z: 5 });
      this.solid(45.6, 5, 2.8, 3.6);
      // cryogenic dewars
      for (const [x, z] of [[46.8, -6.5], [46.8, -8.2], [45.2, -8.6]] as const) {
        b.add('dewar', cyl(0.45, 0.45, 1.6, 16), { x, y: 0.8, z });
        b.add('dewar', new THREE.SphereGeometry(0.45, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), { x, y: 1.6, z });
        this.colliders.push(boxAt(x, z, 1, 1, 1.9));
      }
      const t = 'DANGER  LH2  -253 C';
      const a = paintAspect(t, '#b3261e');
      b.add(`paint:${t}|#b3261e`, wall(0.4 * a, 0.4, 47.94, 2.6, -7, '-x'));
    } else if (r.id === 'bunker') {
      this.rack(b, -43.3, 12, 14, true, 2, 3.4);
      this.crate(b, -36, 18.8, 1.1, 'crateGrey');
      this.crate(b, -34.6, 18.8, 1.1, 'crateGrey');
      this.crate(b, -35.3, 18.8, 0.9, 'crateGrey', 1.1);
      this.crate(b, -33, 5.2, 1.0, 'crateBlue');
      // blast wall segments (low concrete)
      for (const z of [6.8, 17.2]) {
        b.add('padConcrete', box(3, 1.1, 0.5), { x: -40, y: 0.55, z });
        this.solid(-40, z, 3, 0.5, 1.1);
      }
      // low table for small parts
      b.add('steel', box(2.6, 0.08, 1.2), { x: -33.2, y: 0.9, z: 9 });
      for (const dx of [-1.2, 1.2]) for (const dz of [-0.5, 0.5]) b.add('beamDark', box(0.06, 0.9, 0.06), { x: -33.2 + dx, y: 0.45, z: 9 + dz });
      this.solid(-33.2, 9, 2.7, 1.3, 0.95);
    } else if (r.id === 'power') {
      // generator: skid, engine block, radiator, exhaust through the ceiling
      const g = POWER_ROOM.generator;
      b.add('genDark', box(5.2, 0.3, 2.4), { x: g.x, y: 0.15, z: g.z });
      b.add('genYellow', box(4.2, 1.7, 2.0), { x: g.x, y: 1.15, z: g.z });
      b.add('genDark', box(0.4, 1.6, 1.9), { x: g.x - 2.3, y: 1.1, z: g.z });
      for (let i = 0; i < 8; i++) b.add('steel', box(0.42, 0.04, 1.8), { x: g.x - 2.3, y: 0.45 + i * 0.18, z: g.z });
      b.add('steel', cyl(0.14, 0.14, 3.2, 10), { x: g.x + 1.2, y: 3.4, z: g.z - 0.4 });
      b.add('redCan', box(1.2, 0.8, 0.9), { x: g.x + 1.4, y: 2.4, z: g.z + 0.3 });
      this.solid(g.x, g.z, 5.4, 2.6);
      // battery bank: racks with indicator bars
      const bt = POWER_ROOM.battery;
      for (let i = 0; i < 3; i++) {
        b.add('genDark', box(1.2, 2.2, 0.9), { x: bt.x - 1.3 + i * 1.3, y: 1.1, z: bt.z });
        b.add('panelGrey', box(1.0, 0.04, 0.8), { x: bt.x - 1.3 + i * 1.3, y: 2.22, z: bt.z });
      }
      this.solid(bt.x, bt.z, 4.0, 1.1);
      // desk and chair
      b.add('crateWood', box(1.8, 0.08, 0.9), { x: 32.5, y: 0.78, z: 31 });
      for (const dx of [-0.8, 0.8]) b.add('beamDark', box(0.06, 0.78, 0.8), { x: 32.5 + dx, y: 0.39, z: 31 });
      this.solid(32.5, 31, 1.9, 1.0, 0.82);
      // cables from the panel to the generator
      b.add('black', box(4.6, 0.08, 0.12), { x: 39.6, y: 0.04, z: 26.4 });
      const anchor = new THREE.Object3D();
      anchor.position.set(POWER_ROOM.panel.x, 0, POWER_ROOM.panel.z);
      this.anchors.panel = anchor;
    }
  }

  private buildVabEmergency(): void {
    const b = new GeoBatch();
    // red strips along both long walls and over the big door
    for (const sx of [-1, 1]) {
      for (let z = -42; z <= 42; z += 12) b.add('emergency', box(0.08, 0.1, 2.2), { x: sx * (VAB_HALF_W - 0.25), y: 3.2, z: z + 6 });
    }
    for (let x = -24; x <= 24; x += 12) b.add('emergency', box(2.2, 0.1, 0.08), { x, y: 3.2, z: -47.7 });
    this.group.add(b.build(() => zoneGlow('vab', 0xff1a0a, 2.6, 'always'), false));
  }

  /** Lamp bulb of the repair workbench (glows with the Workbench circuit). */
  workbenchBulb: THREE.MeshStandardMaterial | null = null;

  private buildWorkbench(): void {
    const w = WORKBENCH;
    const model = workbenchModel();
    model.group.position.set(w.x, 0, w.z);
    model.group.rotation.y = w.yaw;
    this.group.add(model.group);
    this.workbenchBulb = model.bulb;
    // repair pad on the clear floor in front of it
    const b = new GeoBatch();
    const t = 'REPAIR PAD';
    const a = paintAspect(t, '#e9b20a');
    b.add('lineYellow', xform(new THREE.RingGeometry(w.padR - 0.12, w.padR, 48), { rx: -Math.PI / 2, x: w.padX, y: 0.013, z: w.padZ }));
    b.add(`paint:${t}|#e9b20a`, xform(new THREE.PlaneGeometry(0.45 * a, 0.45), { rx: -Math.PI / 2, ry: Math.PI / 2, x: w.padX + w.padR + 0.5, y: 0.015, z: w.padZ }));
    this.group.add(b.build(mat, false));
    this.colliders.push(boxAt(w.x, w.z, 1.0, 2.8, 2.0), boxAt(w.x + 1.0, w.z - 0.55, 0.4, 0.4, 0.7));
    const anchor = new THREE.Object3D();
    anchor.position.set(w.x, 1.2, w.z);
    this.anchors.workbench = anchor;
  }

  /** Walkable rectangles (rooms + open doorways), shrunk by the player radius. */
  walkRects(r: number): Rect[] {
    const out: Rect[] = [];
    for (const room of ROOM_LIST) {
      const in0 = room.side > 0 ? SHARED_WALL : 0;
      const in1 = room.side < 0 ? SHARED_WALL : 0;
      out.push({ minX: room.x0 + in0 + r, maxX: room.x1 - in1 - r, minZ: room.z0 + r, maxZ: room.z1 - r });
      const door = this.doors[room.id];
      const p = door ? door.passage(r) : {
        minX: room.side * VAB_HALF_W - 1.6, maxX: room.side * VAB_HALF_W + 1.6,
        minZ: room.doorZ - DOOR_W / 2 + r + 0.1, maxZ: room.doorZ - DOOR_W / 2 + DOOR_W * 0.72 - 0.25 - r,
      };
      if (p) out.push(p);
    }
    return out;
  }

  update(dt: number): void {
    for (const d of Object.values(this.doors)) d!.update(dt);
  }
}
