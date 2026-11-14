/**
 * The entry wing and the personnel corridors (playtest-fix phase 5).
 *
 *   vestibule -> lobby -> corridor A -> locker room -> offices -> server room -> break room
 *   -> long service hallway (branches: maintenance corridor to the Power Room, side door of the
 *   Propulsion Lab) -> stairwell up -> control room with the big window over the VAB (the reveal)
 *   -> stairs down to the VAB floor.
 *   West: a personnel door in the VAB wall, a link corridor and stubs to the Warehouse and the Bunker.
 *
 * Everything is a zone (zones.ts): thick shadow-casting walls, its own lights, and its geometry
 * is hidden unless the player is in it or sees it through an open door (doors = culling portals).
 * Hallways are dressed with instanced kit modules (pipe runs, cable trays, door frames,
 * emergency lights, ceiling fixtures). Wayfinding is painted on the floor and written on signs.
 */
import * as THREE from 'three';
import { mergeStatic } from '../world/merge';
import { storyAudio } from '../core/storyAudio';
import { GeoBatch, bevelBox, cyl, rawBox } from '../parts/geo';
import { makeCanvas } from '../parts/textures';
import { drawEmblem } from '../world/materials';
import type { Interactable } from '../player/interaction';
import type { BoxCollider } from '../world/colliders';
import { slab, wallSlabs, type WallOpening } from '../world/slab';
import { paintAspect, worldMaterial } from '../world/worldMaterials';
import { kitMaterial } from '../kit/kit';
import { cableTray, chair, consoleDesk, crate, desk, door as doorLeaf, emergencyLight, lockers, pipeRun, shelf } from '../kit/props';
import { ROOM_SIDE_DOORS, VAB_EXTRA_OPENINGS } from './layout';
import { accent, key, zoneGlow, ZONES, type LightDef, type Zone } from './zones';

const T = 0.15;
/** Clear width of a hinged doorway (>= 1.2 m so a 0.3 m capsule never snags the frame). */
const DOOR_W = 1.2;
const DOOR_H = 2.14;
/** Upper floor (control room). */
export const UP = 3.3;

const RED = 0xff2a14;
const WARM = 0xffe2bd;
const COOL = 0xdfeaff;
const AURORA = 0x7fe0b4;

interface WZone extends Zone {
  wallMat: string;
  floorMat: string;
  /** Corridor: dressed with pipes / trays along its long axis. */
  hall?: boolean;
}

function z(id: string, name: string, x0: number, x1: number, z0: number, z1: number, o: Partial<WZone> = {}): WZone {
  return {
    id, name, x0, x1, z0, z1, y0: 0, h: 3, power: 'gen', amb: [0.05, 0.22], ambColor: [0x94a6b8, 0xfff0dc], tint: 0xb8bbbd,
    lights: [], wallMat: 'enamelGrime', floorMat: 'floor', ...o,
  };
}

export const WING: WZone[] = [
  z('vestibule', 'ENTRANCE', 45.2, 47.8, 62.3, 65.3, { wallMat: 'paintGray' }),
  z('lobby', 'LOBBY', 36, 48, 52.3, 62, { h: 3.4 }),
  z('corrA', 'CORRIDOR A', 45.6, 48, 46.5, 52, { hall: true, wallMat: 'paintGray' }),
  z('lockers', 'LOCKER ROOM', 40.3, 45.3, 46.5, 52, { wallMat: 'paintGray' }),
  z('offices', 'OFFICES', 40.3, 48, 37.5, 46.2),
  z('server', 'SERVER ROOM', 42.3, 48, 28, 37.2, { wallMat: 'graphite', ambColor: [0x8aa4d0, 0xdfeaff], tint: 0x60666e }),
  z('break', 'BREAK ROOM', 42.3, 48, 16, 27.7),
  z('service', 'SERVICE HALLWAY', 48.3, 50.7, -33, 36, { hall: true, wallMat: 'grayGrime', tint: 0xa4a8ac, amb: [0.075, 0.24] }),
  z('maint', 'MAINTENANCE', 32, 48, 13.4, 15.7, { hall: true, h: 2.7, wallMat: 'grayGrime', tint: 0xa4a8ac, amb: [0.075, 0.24] }),
  z('stairE', 'STAIRWELL', 40.6, 48, -33, -30.6, { h: 6.6, wallMat: 'grayGrime', tint: 0xa4a8ac, amb: [0.075, 0.24] }),
  z('ctrl', 'CONTROL ROOM', 30.3, 40.3, -33, -15, { y0: UP, h: 3.2, wallMat: 'graphite', ambColor: [0x8fa8c0, 0xe6eeff], tint: 0x60666e }),
  z('wl1', 'WEST LINK', -41.5, -30.3, -5.2, -2.8, { hall: true, wallMat: 'grayGrime', tint: 0xa4a8ac, amb: [0.075, 0.24] }),
  z('wl2', 'TO WAREHOUSE', -41.5, -39.1, -11.7, -5.5, { hall: true, wallMat: 'grayGrime', tint: 0xa4a8ac, amb: [0.075, 0.24] }),
  z('wl3', 'TO BUNKER', -38.9, -36.5, -2.5, 3.7, { hall: true, wallMat: 'grayGrime', tint: 0xa4a8ac, amb: [0.075, 0.24] }),
];

/** A doorway between two zones. `axis` 'x': the wall runs along x (constant z = at); 'z': runs along z (constant x = at). */
export interface DoorDef {
  id: string;
  a: string;
  b: string;
  axis: 'x' | 'z';
  at: number;
  c: number;
  y: number;
  /** Open archway (no leaf), wider than a door. */
  arch?: number;
  sign?: string;
  /** Which side the sign faces: +1 = towards +axis-normal. */
  signSide?: 1 | -1;
}

export const DOORS: DoorDef[] = [
  { id: 'd1', a: 'vestibule', b: 'lobby', axis: 'x', at: 62.15, c: 46.5, y: 0, sign: 'LOBBY', signSide: 1 },
  { id: 'd2', a: 'lobby', b: 'corrA', axis: 'x', at: 52.15, c: 46.8, y: 0, sign: 'STAFF ONLY', signSide: 1 },
  { id: 'd3', a: 'corrA', b: 'lockers', axis: 'z', at: 45.45, c: 49, y: 0, sign: 'LOCKERS', signSide: 1 },
  { id: 'd4', a: 'lockers', b: 'offices', axis: 'x', at: 46.35, c: 43, y: 0, sign: 'OFFICES', signSide: 1 },
  { id: 'd5', a: 'offices', b: 'server', axis: 'x', at: 37.35, c: 46, y: 0, sign: 'SERVER ROOM', signSide: 1 },
  { id: 'd6', a: 'server', b: 'break', axis: 'x', at: 27.85, c: 45.5, y: 0, sign: 'BREAK ROOM', signSide: 1 },
  { id: 'd7', a: 'break', b: 'service', axis: 'z', at: 48.15, c: 22, y: 0, sign: 'SERVICE HALLWAY', signSide: -1 },
  { id: 'd8', a: 'maint', b: 'service', axis: 'z', at: 48.15, c: 14.55, y: 0, sign: 'POWER ROOM', signSide: 1 },
  { id: 'd9', a: 'maint', b: 'power', axis: 'x', at: 15.85, c: 33.5, y: 0, sign: 'POWER ROOM', signSide: -1 },
  { id: 'd10', a: 'lab', b: 'service', axis: 'z', at: 48.15, c: 1.2, y: 0, sign: 'PROPULSION LAB', signSide: 1 },
  { id: 'a1', a: 'stairE', b: 'service', axis: 'z', at: 48.15, c: -31.8, y: 0, arch: 1.6, sign: 'CONTROL ROOM  UP', signSide: 1 },
  { id: 'd11', a: 'ctrl', b: 'stairE', axis: 'z', at: 40.45, c: -31.8, y: UP, sign: 'CONTROL ROOM', signSide: 1 },
  { id: 'd12', a: 'vab', b: 'ctrl', axis: 'z', at: 30.15, c: -16.3, y: UP, sign: 'ASSEMBLY FLOOR', signSide: 1 },
  { id: 'd13', a: 'wl1', b: 'vab', axis: 'z', at: -30.15, c: -4, y: 0, sign: 'WAREHOUSE  /  BUNKER', signSide: 1 },
  { id: 'a2', a: 'wl2', b: 'wl1', axis: 'x', at: -5.35, c: -40.3, y: 0, arch: 2.1 },
  { id: 'a3', a: 'wl1', b: 'wl3', axis: 'x', at: -2.65, c: -37.7, y: 0, arch: 2.1 },
  { id: 'd14', a: 'warehouse', b: 'wl2', axis: 'x', at: -11.85, c: -40.3, y: 0, sign: 'WAREHOUSE', signSide: 1 },
  { id: 'd15', a: 'wl3', b: 'bunker', axis: 'x', at: 3.85, c: -37.7, y: 0, sign: 'STORAGE BUNKER', signSide: -1 },
];

/** Control room window into the VAB (z range, y range). */
export const WINDOW = { z0: -29.2, z1: -18.8, y0: UP + 1.0, y1: UP + 2.9 };
/** Stairs from the control room door down to the VAB floor (inside the VAB, along the east wall). */
const VSTAIR = { x0: 27.0, x1: 28.5, zTop: -15.5, zBot: -10.4, landZ0: -17.1 };
/** East stairwell: the ramp runs along x. */
const ESTAIR = { xBot: 47.4, xTop: 42.2 };
/** Where the player arrives from outside. */
export const ARRIVAL = { x: 46.5, z: 64.4, yaw: 0 };

// ---- holes in the existing buildings (read by hangar.ts / rooms.ts when they build their walls)
VAB_EXTRA_OPENINGS[1].push(
  { a0: WINDOW.z0, a1: WINDOW.z1, y0: WINDOW.y0, y1: WINDOW.y1 },
  { a0: -16.3 - DOOR_W / 2, a1: -16.3 + DOOR_W / 2, y0: UP, y1: UP + DOOR_H },
);
VAB_EXTRA_OPENINGS[-1].push({ a0: -4 - DOOR_W / 2, a1: -4 + DOOR_W / 2, y0: 0, y1: DOOR_H });
ROOM_SIDE_DOORS.power = [{ wall: 'z0', a0: 33.5 - DOOR_W / 2, a1: 33.5 + DOOR_W / 2, y1: DOOR_H }];
ROOM_SIDE_DOORS.lab = [{ wall: 'x1', a0: 1.2 - DOOR_W / 2, a1: 1.2 + DOOR_W / 2, y1: DOOR_H }];
ROOM_SIDE_DOORS.warehouse = [{ wall: 'z1', a0: -40.3 - DOOR_W / 2, a1: -40.3 + DOOR_W / 2, y1: DOOR_H }];
ROOM_SIDE_DOORS.bunker = [{ wall: 'z0', a0: -37.7 - DOOR_W / 2, a1: -37.7 + DOOR_W / 2, y1: DOOR_H }];

// ---- lights per zone (zones.ts units: candela, E = cd / d^2)
function hallLights(zn: WZone): LightDef[] {
  const out: LightDef[] = [];
  const alongZ = zn.z1 - zn.z0 > zn.x1 - zn.x0;
  const len = alongZ ? zn.z1 - zn.z0 : zn.x1 - zn.x0;
  const n = Math.max(1, Math.round(len / 7));
  const cx = (zn.x0 + zn.x1) / 2;
  const cz = (zn.z0 + zn.z1) / 2;
  const top = zn.y0 + Math.min(zn.h, 3) - 0.15;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const x = alongZ ? cx : zn.x0 + len * t;
    const zz = alongZ ? zn.z0 + len * t : cz;
    // narrow cones: pools of light on the floor, never onto the far side of a wall
    out.push(accent(x, top, zz, x, zn.y0, zz, 30, RED, 'dark', 0.42, 0.2));
    out.push(accent(x, top, zz, x, zn.y0, zz, 26, WARM, 'lit', 0.5));
  }
  return out;
}

function roomLights(zn: WZone, cd: number, color: number, extra: LightDef[] = []): LightDef[] {
  const cx = (zn.x0 + zn.x1) / 2;
  const cz = (zn.z0 + zn.z1) / 2;
  const top = zn.y0 + zn.h - 0.15;
  const k = key(cx, top, cz, cd, color, 1.1);
  k.ty = zn.y0;
  k.range = zn.h * 3 + 6;
  return [k, accent(cx, top, cz, cx, zn.y0, cz, 14, RED, 'dark', 0.5, 0.2), ...extra];
}

function setLights(): void {
  const by = Object.fromEntries(WING.map((w) => [w.id, w]));
  for (const w of WING) if (w.hall) w.lights = hallLights(w);
  by.vestibule.lights = [accent(46.5, 2.8, 63.8, 46.5, 0, 63.8, 14, RED, 'always', 0.5, 0.2)];
  by.lobby.lights = roomLights(by.lobby, 120, WARM, [
    // cold aurora light through the two front windows, the reception desk lamp on its battery
    accent(39, 2.9, 61.6, 39, 0, 59.2, 34, AURORA, 'always', 0.6, 0.3),
    accent(43, 2.9, 61.6, 43, 0, 59.2, 34, AURORA, 'always', 0.6, 0.3),
    accent(41, 1.6, 56.2, 41, 1.0, 56.6, 5, 0xffc27a, 'dark', 0.9, 0.5),
  ]);
  by.lockers.lights = roomLights(by.lockers, 70, WARM, [accent(41.2, 2.6, 47.4, 41.4, 0, 47.9, 9, 0xffa030, 'dark', 0.6, 1)]);
  by.offices.lights = roomLights(by.offices, 110, WARM, [
    // one monitor still on its UPS, a desk lamp, the whiteboard picture light when powered
    accent(42.0, 1.5, 40.0, 42.4, 0.75, 40.2, 5, 0x7fb8ff, 'always', 0.9, 0.3),
    accent(46.0, 1.5, 44.0, 45.8, 0.75, 44.2, 6, 0xffc27a, 'lit', 0.9),
    accent(40.9, 2.6, 42, 40.5, 1.5, 42, 9, COOL, 'lit', 0.8),
  ]);
  by.server.lights = roomLights(by.server, 90, COOL, [
    accent(43.6, 2.7, 30.5, 43.6, 0, 30.5, 9, 0x4f8cff, 'always', 0.45, 1),
    accent(46.7, 2.7, 34.5, 46.7, 0, 34.5, 9, 0x4f8cff, 'always', 0.45, 0.6),
    accent(45.1, 2.7, 32.5, 45.1, 0, 32.5, 12, 0x9fd0ff, 'always', 0.4, 0.3),
  ]);
  by.break.lights = roomLights(by.break, 90, WARM, [accent(43.2, 2.2, 18.0, 43.6, 0, 18.4, 9, 0x8fe0ff, 'always', 0.7, 0.4)]);
  by.stairE.lights = [
    accent(46.5, 2.9, -31.8, 46.5, 0, -31.8, 16, RED, 'dark', 0.45, 0.2),
    accent(42.0, UP + 2.9, -31.8, 42.0, UP, -31.8, 16, RED, 'dark', 0.45, 0.2),
    accent(44.5, UP + 2.9, -31.8, 44.5, 1.6, -31.8, 40, WARM, 'lit', 0.5),
  ];
  by.ctrl.lights = roomLights(by.ctrl, 110, COOL, [
    // standby LEDs of the console rows, the map table
    accent(34, UP + 2.6, -22, 34, UP + 0.8, -22, 7, 0xffa030, 'dark', 0.7, 0.4),
    accent(34, UP + 2.6, -27, 34, UP + 0.8, -27, 7, 0x58ff90, 'always', 0.6, 0.3),
    accent(39.3, UP + 2.6, -24, 39.3, UP + 0.8, -24, 12, 0x7fb8ff, 'lit', 0.8),
  ]);
}

interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  y0?: number;
  y1?: number;
}

class WingDoor {
  open = 0;
  target = 0;
  private idle = 0;
  constructor(readonly def: DoorDef, readonly pivot: THREE.Object3D | null) {
    if (def.arch) this.open = this.target = 1;
  }

  update(dt: number, px: number, pz: number, py: number): void {
    if (!this.pivot) return;
    const before = this.open;
    this.open += Math.sign(this.target - this.open) * Math.min(Math.abs(this.target - this.open), dt / 0.7);
    const k = this.open * this.open * (3 - 2 * this.open);
    this.pivot.rotation.y = k * 1.65;
    if (before > 0 && this.open === 0) storyAudio.lever(false);
    // closes by itself once the player has moved on (keeps zones culled)
    if (this.target === 1) {
      const d = this.def;
      const dist = Math.hypot(px - (d.axis === 'x' ? d.c : d.at), pz - (d.axis === 'x' ? d.at : d.c)) + Math.abs(py - d.y) * 2;
      this.idle = dist > 5 ? this.idle + dt : 0;
      if (this.idle > 3) this.target = 0;
    }
  }
}

/** Instanced kit modules of one zone. */
class Instancer {
  private items = new Map<string, { proto: THREE.Group; mats: THREE.Matrix4[] }>();
  private static protos = new Map<string, THREE.Group>();

  add(name: string, make: () => THREE.Group, x: number, y: number, zz: number, ry = 0, rz = 0, s: [number, number, number] = [1, 1, 1]): void {
    let it = this.items.get(name);
    if (!it) {
      let proto = Instancer.protos.get(name);
      if (!proto) Instancer.protos.set(name, (proto = make()));
      this.items.set(name, (it = { proto, mats: [] }));
    }
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, zz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, rz, 'YXZ')), new THREE.Vector3(...s));
    it.mats.push(m);
  }

  /** @param zone screens and lamp strips of the props glow only while this zone has power */
  build(zone?: string): THREE.Group {
    const g = new THREE.Group();
    const powered = zone ? new Map<THREE.Material, THREE.Material>([[kitMaterial('screen'), zoneGlow(zone, 0x4fc3f7, 1.5, 'lit')], [kitMaterial('ledStrip'), zoneGlow(zone, 0xdfeeff, 2.2, 'lit')]]) : null;
    for (const it of this.items.values()) {
      for (const child of it.proto.children) {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) continue;
        const m0 = mesh.material as THREE.Material;
        const inst = new THREE.InstancedMesh(mesh.geometry, powered?.get(m0) ?? m0, it.mats.length);
        it.mats.forEach((m, i) => inst.setMatrixAt(i, m));
        inst.castShadow = mesh.castShadow;
        inst.receiveShadow = true;
        inst.frustumCulled = false;
        g.add(inst);
      }
    }
    return g;
  }
}

function frame(): THREE.Group {
  const b = new GeoBatch();
  for (const s of [-1, 1]) b.add('graphite', bevelBox(0.08, DOOR_H + 0.02, 0.36, 0.01), { x: s * (DOOR_W / 2 + 0.03), y: DOOR_H / 2 });
  b.add('graphite', bevelBox(DOOR_W + 0.14, 0.08, 0.36, 0.01), { y: DOOR_H + 0.03 });
  b.add('hazard', rawBox(DOOR_W, 0.07, 0.37), { y: DOOR_H + 0.11 });
  b.add('brushedSteel', rawBox(DOOR_W, 0.012, 0.34), { y: 0.006 });
  return b.build(kitMaterial, true);
}

function ceilingFixture(): THREE.Group {
  const b = new GeoBatch();
  b.add('graphite', bevelBox(1.5, 0.07, 0.26, 0.01), { y: -0.035 });
  return b.build(kitMaterial, false);
}

const mat = kitMaterial;

function canvasPlane(w: number, h: number, pxW: number, pxH: number, draw: (c: CanvasRenderingContext2D) => void, emissive = 0): THREE.Mesh {
  const [c, ctx] = makeCanvas(pxW, pxH);
  draw(ctx);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.8, emissive: emissive ? 0xffffff : 0x000000, emissiveMap: emissive ? t : null, emissiveIntensity: emissive });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
}

export class Wing {
  readonly group = new THREE.Group();
  readonly colliders: BoxCollider[] = [];
  readonly doors: WingDoor[] = [];
  readonly interactables: Interactable[] = [];
  private zoneGroups = new Map<string, THREE.Group>();
  /** Every zone shell (floor, walls, ceiling), merged by material: always drawn, always shadowing. */
  private shells = new THREE.Group();
  /** Ceiling fixtures, pipes, trays and emergency lights of every zone: one InstancedMesh per piece. */
  private hallInst = new Instancer();
  /** The control room has been entered (the reveal runs once). */
  revealT = -1;

  constructor() {
    setLights();
    for (const w of WING) if (!ZONES.includes(w)) ZONES.push(w);
    for (const w of WING) this.buildZone(w);
    this.group.add(this.hallInst.build());
    mergeStatic(this.shells);
    this.group.add(this.shells);
    this.buildDoors();
    this.buildVabStair();
    this.buildEastStair();
    this.furnish();
    const skip = new Set<THREE.Object3D>(this.interactables.flatMap((i) => i.targets));
    for (const g of this.zoneGroups.values()) mergeStatic(g, skip);
    this.group.name = 'wing';
  }

  private zg(id: string): THREE.Group {
    let g = this.zoneGroups.get(id);
    if (!g) {
      g = new THREE.Group();
      g.name = `zone-${id}`;
      this.zoneGroups.set(id, g);
      this.group.add(g);
    }
    return g;
  }

  /** Door openings of a zone wall. */
  private openings(zn: WZone, wall: 'x0' | 'x1' | 'z0' | 'z1'): WallOpening[] {
    const out: WallOpening[] = [];
    for (const d of DOORS) {
      if (d.a !== zn.id && d.b !== zn.id) continue;
      const w = (d.arch ?? DOOR_W) / 2;
      const hgt = d.arch ? 2.5 : DOOR_H;
      const edge = wall === 'x0' ? zn.x0 : wall === 'x1' ? zn.x1 : wall === 'z0' ? zn.z0 : zn.z1;
      const onX = wall[0] === 'x';
      if ((d.axis === 'z') !== onX) continue;
      if (Math.abs(d.at - edge) > 0.2) continue;
      out.push({ a0: d.c - w, a1: d.c + w, y0: d.y, y1: d.y + hgt });
    }
    if (zn.id === 'ctrl' && wall === 'x0') out.push({ a0: WINDOW.z0, a1: WINDOW.z1, y0: WINDOW.y0, y1: WINDOW.y1 });
    return out;
  }

  private buildZone(zn: WZone): void {
    const g = this.zg(zn.id);
    const b = new GeoBatch();
    const y0 = zn.y0;
    const y1 = zn.y0 + zn.h;
    const wy0 = zn.id === 'ctrl' ? 0 : y0;
    // floor slab, ceiling slab, four walls with their door openings
    b.add(zn.floorMat, slab(zn.x0 - T, zn.x1 + T, y0 - 0.2, y0, zn.z0 - T, zn.z1 + T, 6));
    b.add(zn.wallMat, slab(zn.x0 - T, zn.x1 + T, y1, y1 + T, zn.z0 - T, zn.z1 + T));
    for (const s of wallSlabs('z', zn.x0 - T, zn.x0, zn.z0 - T, zn.z1 + T, wy0, y1, this.openings(zn, 'x0'))) b.add(zn.wallMat, s);
    for (const s of wallSlabs('z', zn.x1, zn.x1 + T, zn.z0 - T, zn.z1 + T, wy0, y1, this.openings(zn, 'x1'))) b.add(zn.wallMat, s);
    for (const s of wallSlabs('x', zn.z0 - T, zn.z0, zn.x0, zn.x1, wy0, y1, this.openings(zn, 'z0'))) b.add(zn.wallMat, s);
    for (const s of wallSlabs('x', zn.z1, zn.z1 + T, zn.x0, zn.x1, wy0, y1, this.openings(zn, 'z1'))) b.add(zn.wallMat, s);
    // dark skirting
    const sk = (w: number, d: number, x: number, zz: number) => b.add('wallBase', rawBox(w, 0.12, d), { x, y: y0 + 0.06, z: zz });
    sk(zn.x1 - zn.x0, 0.03, (zn.x0 + zn.x1) / 2, zn.z0 + 0.015);
    sk(zn.x1 - zn.x0, 0.03, (zn.x0 + zn.x1) / 2, zn.z1 - 0.015);
    sk(0.03, zn.z1 - zn.z0, zn.x0 + 0.015, (zn.z0 + zn.z1) / 2);
    sk(0.03, zn.z1 - zn.z0, zn.x1 - 0.015, (zn.z0 + zn.z1) / 2);
    // shells always render (and cast shadows) so walls never pop in; only the furnishing is culled
    this.shells.add(b.build(mat, true));

    // fixtures: ceiling light panels (glow with power) and red emergency strips (glow without)
    const fx = new GeoBatch();
    const inst = this.hallInst;
    const alongZ = zn.z1 - zn.z0 > zn.x1 - zn.x0;
    const len = alongZ ? zn.z1 - zn.z0 : zn.x1 - zn.x0;
    const cx = (zn.x0 + zn.x1) / 2;
    const cz = (zn.z0 + zn.z1) / 2;
    const top = Math.min(y1, y0 + 3.4);
    const n = Math.max(1, Math.round(len / 4.5));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = alongZ ? cx : zn.x0 + len * t;
      const zz = alongZ ? zn.z0 + len * t : cz;
      inst.add('fixture', ceilingFixture, x, top, zz, alongZ ? Math.PI / 2 : 0);
      fx.add('panel', rawBox(alongZ ? 0.16 : 1.3, 0.02, alongZ ? 1.3 : 0.16), { x, y: top - 0.08, z: zz });
      if (i % 2 === 0) fx.add('strip', rawBox(alongZ ? 0.03 : 0.5, 0.03, alongZ ? 0.5 : 0.03), { x: alongZ ? zn.x0 + 0.03 : x, y: y0 + 2.45, z: alongZ ? zz : zn.z0 + 0.03 });
    }
    if (zn.hall) {
      // pipes and a cable tray hang under the ceiling along the hallway, emergency lights on the wall
      const step = 3;
      for (let a = 1.5; a < len - 0.5; a += step) {
        const x = alongZ ? zn.x1 - 0.55 : zn.x0 + a;
        const zz = alongZ ? zn.z0 + a : zn.z1 - 0.55;
        inst.add('pipes', () => pipeRun(3), x, top, zz, alongZ ? Math.PI / 2 : 0, Math.PI, [1, 0.55, 0.8]);
        inst.add('tray', () => cableTray(3), alongZ ? zn.x0 + 0.35 : zn.x0 + a, top, alongZ ? zn.z0 + a : zn.z0 + 0.35, alongZ ? Math.PI / 2 : 0, Math.PI, [1, 0.5, 1]);
      }
      for (let a = 3; a < len - 1; a += 9) {
        if (alongZ) inst.add('elight', emergencyLight, zn.x1 - 0.02, y0, zn.z0 + a, -Math.PI / 2);
        else inst.add('elight', emergencyLight, zn.x0 + a, y0, zn.z1 - 0.02, Math.PI);
      }
    }
    g.add(fx.build((k) => (k === 'panel' ? zoneGlow(zn.id, 0xfff2dd, 2.6, 'lit') : zoneGlow(zn.id, 0xff1a0a, 3, 'dark')), false));

    // walls are solid: colliders just outside the interior (the walk rectangles do the real work)
  }

  private buildDoors(): void {
    const inst = new Instancer();
    for (const d of DOORS) {
      const ry = d.axis === 'x' ? 0 : Math.PI / 2;
      const x = d.axis === 'x' ? d.c : d.at;
      const zz = d.axis === 'x' ? d.at : d.c;
      let pivot: THREE.Object3D | null = null;
      // frames and leaves live in the wing root so they stay visible from both sides
      if (!d.arch) {
        inst.add('frame', frame, x, d.y, zz, ry);
        pivot = new THREE.Group();
        const leaf = doorLeaf();
        leaf.scale.x = (DOOR_W - 0.1) / 1.0;
        leaf.position.x = DOOR_W / 2 - 0.05;
        pivot.add(leaf);
        // hinge on the -along side of the opening
        const hx = d.axis === 'x' ? d.c - DOOR_W / 2 + 0.05 : d.at;
        const hz = d.axis === 'x' ? d.at : d.c + DOOR_W / 2 - 0.05;
        const holder = new THREE.Group();
        holder.position.set(hx, d.y, hz);
        holder.rotation.y = ry;
        holder.add(pivot);
        this.group.add(holder);
      }
      const door = new WingDoor(d, pivot);
      this.doors.push(door);
      if (pivot) {
        const hit = new THREE.Mesh(new THREE.BoxGeometry(d.axis === 'x' ? DOOR_W : 0.5, DOOR_H, d.axis === 'x' ? 0.5 : DOOR_W), new THREE.MeshBasicMaterial({ visible: false }));
        hit.position.set(x, d.y + DOOR_H / 2, zz);
        this.group.add(hit);
        const toggle = () => {
          door.target = door.target > 0.5 ? 0 : 1;
          storyAudio.lever(true);
        };
        this.interactables.push({ targets: [hit], range: 2.6, label: () => (door.target > 0.5 ? '[E] Close the door' : '[E] Open the door'), onInteract: toggle });
      }
      // sign above the doorway, on the side people come from
      if (d.sign) {
        const a = paintAspect(d.sign, '#e9b20a');
        const side = d.signSide ?? 1;
        const plate = new GeoBatch();
        const off = 0.2 * side;
        plate.add('graphite', rawBox(0.2 * a + 0.16, 0.26, 0.02), {});
        plate.add(`paint:${d.sign}|#e9b20a`, new THREE.PlaneGeometry(0.2 * a, 0.2), { z: 0.012 });
        const pg = plate.build(mat, false);
        pg.position.set(d.axis === 'x' ? d.c : d.at + off, d.y + DOOR_H + 0.36, d.axis === 'x' ? d.at + off : d.c);
        pg.rotation.y = d.axis === 'x' ? (side > 0 ? 0 : Math.PI) : side > 0 ? Math.PI / 2 : -Math.PI / 2;
        this.group.add(pg);
      }
    }
    this.group.add(inst.build());
  }

  /** Open-frame steel stair with landing inside the VAB, from the control room door down to the floor. */
  private buildVabStair(): void {
    const S = VSTAIR;
    const b = new GeoBatch();
    const run = S.zBot - S.zTop;
    const steps = 18;
    const a = Math.atan2(UP, run);
    const len = Math.hypot(UP, run);
    const cx = (S.x0 + S.x1) / 2;
    // landing: grating deck on posts, kick plate, rails on the open sides
    b.add('grating', bevelBox(30 - S.x0, 0.06, S.zTop - S.landZ0, 0.01), { x: (S.x0 + 30) / 2, y: UP - 0.03, z: (S.landZ0 + S.zTop) / 2 });
    for (const [px, pz] of [[S.x0 + 0.08, S.landZ0 + 0.08], [S.x0 + 0.08, S.zTop - 0.08], [28.45, S.landZ0 + 0.08]]) b.add('graphite', bevelBox(0.12, UP - 0.06, 0.12, 0.015), { x: px, y: (UP - 0.06) / 2, z: pz });
    for (let i = 0; i < steps; i++) {
      const t = (i + 0.5) / steps;
      b.add('grating', bevelBox(S.x1 - S.x0 - 0.1, 0.035, run / steps + 0.03, 0.006), { x: cx, y: UP * (1 - t) - 0.02, z: S.zTop + run * t });
    }
    for (const sx of [S.x0 + 0.03, S.x1 - 0.03]) {
      b.add('graphite', rawBox(0.05, 0.26, len), { x: sx, y: UP / 2 - 0.14, z: (S.zTop + S.zBot) / 2, rx: a });
      b.add('safetyYellow', cyl(0.024, 0.024, len, 8), { x: sx, y: UP / 2 + 1.0, z: (S.zTop + S.zBot) / 2, rx: a + Math.PI / 2 });
      b.add('safetyYellow', cyl(0.018, 0.018, len, 8), { x: sx, y: UP / 2 + 0.5, z: (S.zTop + S.zBot) / 2, rx: a + Math.PI / 2 });
      for (const t of [0.02, 0.34, 0.67, 0.98]) b.add('safetyYellow', cyl(0.02, 0.02, 1.0, 8), { x: sx, y: UP * (1 - t) + 0.5, z: S.zTop + run * t });
    }
    const rail = (x0: number, z0: number, x1: number, z1: number) => {
      const l = Math.hypot(x1 - x0, z1 - z0);
      const ry = Math.atan2(-(z1 - z0), x1 - x0);
      for (const h of [1.0, 0.5]) b.add('safetyYellow', cyl(0.022, 0.022, l, 8), { x: (x0 + x1) / 2, y: UP + h, z: (z0 + z1) / 2, rz: Math.PI / 2, ry });
      for (const t of [0, 0.5, 1]) b.add('safetyYellow', cyl(0.02, 0.02, 1.0, 8), { x: x0 + (x1 - x0) * t, y: UP + 0.5, z: z0 + (z1 - z0) * t });
      this.colliders.push({ minX: Math.min(x0, x1) - 0.05, maxX: Math.max(x0, x1) + 0.05, minZ: Math.min(z0, z1) - 0.05, maxZ: Math.max(z0, z1) + 0.05, minY: UP - 0.3 });
    };
    rail(S.x0, S.landZ0, 30, S.landZ0);
    rail(S.x0, S.landZ0, S.x0, S.zTop);
    rail(S.x1, S.zTop, 30, S.zTop);
    const t = 'CONTROL ROOM';
    const ta = paintAspect(t, '#e9b20a');
    b.add(`paint:${t}|#e9b20a`, new THREE.PlaneGeometry(0.3 * ta, 0.3), { x: 29.96, y: 1.9, z: S.zBot - 1.5, ry: -Math.PI / 2 });
    this.group.add(b.build(mat, true));
    // from the floor the stair is solid: one box per step band, only blocking feet below it
    const bands = 9;
    for (let i = 0; i < bands; i++) {
      const z0 = S.zTop + (run * i) / bands;
      const z1 = S.zTop + (run * (i + 1)) / bands;
      const low = UP * (1 - (i + 1) / bands);
      if (low < 0.35) continue;
      this.colliders.push({ minX: S.x0, maxX: S.x1, minZ: z0, maxZ: z1, maxY: low - 0.3 });
    }
    this.colliders.push({ minX: S.x0, maxX: 30, minZ: S.landZ0, maxZ: S.zTop, maxY: UP - 0.6 });
    // side rails of the flight (both levels)
    this.colliders.push({ minX: S.x0 - 0.06, maxX: S.x0, minZ: S.zTop, maxZ: S.zBot - 0.2 }, { minX: S.x1, maxX: S.x1 + 0.06, minZ: S.zTop, maxZ: S.zBot - 0.2 });
  }

  private buildEastStair(): void {
    const g = this.zg('stairE');
    const zn = WING.find((w) => w.id === 'stairE')!;
    const b = new GeoBatch();
    const E = ESTAIR;
    const run = E.xBot - E.xTop;
    const steps = 18;
    const cz = (zn.z0 + zn.z1) / 2;
    for (let i = 0; i < steps; i++) {
      const y = (UP * (i + 1)) / steps;
      b.add('concrete', rawBox(run / steps + 0.01, y, zn.z1 - zn.z0), { x: E.xBot - (run * (i + 0.5)) / steps, y: y / 2, z: cz });
      b.add('hazard', rawBox(0.04, 0.012, zn.z1 - zn.z0), { x: E.xBot - (run * i) / steps - 0.03, y: y + 0.006, z: cz });
    }
    // upper landing slab
    b.add('concrete', slab(zn.x0, E.xTop, 0, UP, zn.z0, zn.z1, 3));
    const a = Math.atan2(UP, run);
    const len = Math.hypot(UP, run);
    for (const sz of [zn.z0 + 0.08, zn.z1 - 0.08]) b.add('safetyYellow', cyl(0.024, 0.024, len, 8), { x: (E.xBot + E.xTop) / 2, y: UP / 2 + 0.95, z: sz, rz: Math.PI / 2 - a });
    const t = 'CONTROL ROOM';
    const ta = paintAspect(t, '#e9b20a');
    b.add(`paint:${t}|#e9b20a`, new THREE.PlaneGeometry(0.34 * ta, 0.34), { x: 44.6, y: 3.6, z: zn.z0 + 0.012 });
    g.add(b.build(mat, true));
  }

  /** Furniture, posters, whiteboard, racks, consoles and the big window. */
  private furnish(): void {
    const per = new Map<string, Instancer>();
    const put = (zone: string, name: string, make: () => THREE.Group, x: number, zz: number, ry = 0, w = 0, d = 0, hgt = 1.0, y = 0) => {
      let i = per.get(zone);
      if (!i) per.set(zone, (i = new Instancer()));
      i.add(name, make, x, y, zz, ry);
      if (w > 0) this.colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: zz - d / 2, maxZ: zz + d / 2, minY: y - 0.2, maxY: y + hgt });
    };
    const H = Math.PI / 2;
    const extra = (zone: string) => {
      const b = new GeoBatch();
      return { b, done: () => this.zg(zone).add(b.build(mat, true)) };
    };

    // ---- vestibule: the outer door (shut against the storm), a mat, a notice board
    {
      const { b, done } = extra('vestibule');
      b.add('paintGray', bevelBox(1.0, 2.1, 0.07, 0.01), { x: 46.5, y: 1.05, z: 65.28 });
      b.add('graphite', bevelBox(1.26, 0.08, 0.2, 0.01), { x: 46.5, y: 2.17, z: 65.26 });
      b.add('rubber', rawBox(1.2, 0.012, 0.8), { x: 46.5, y: 0.006, z: 64.6 });
      b.add('enamelWhite', rawBox(0.02, 0.6, 0.9), { x: 45.22, y: 1.5, z: 63.8 });
      done();
    }
    // ---- lobby: reception desk, waiting chairs, mission posters, dead screens, front windows
    {
      const { b, done } = extra('lobby');
      b.add('trimGraphite', bevelBox(4.2, 1.05, 0.7, 0.03), { x: 41, y: 0.525, z: 56.4 });
      b.add('brushedSteel', bevelBox(4.4, 0.05, 0.9, 0.012), { x: 41, y: 1.07, z: 56.4 });
      b.add('trimGraphite', bevelBox(0.7, 1.05, 1.6, 0.03), { x: 39.25, y: 0.525, z: 55.3 });
      b.add('accentBlue', rawBox(4.0, 0.06, 0.02), { x: 41, y: 0.6, z: 56.76 });
      // desk lamp (battery), two dead monitors, a bell
      b.add('graphite', cyl(0.06, 0.08, 0.02, 12), { x: 41, y: 1.105, z: 56.3 });
      b.add('graphite', cyl(0.012, 0.012, 0.42, 6), { x: 41, y: 1.3, z: 56.3, rz: 0.2 });
      b.add('safetyYellow', new THREE.ConeGeometry(0.09, 0.1, 12, 1, true), { x: 40.95, y: 1.52, z: 56.3 });
      for (const x of [39.9, 42.3]) {
        b.add('graphite', bevelBox(0.5, 0.32, 0.03, 0.006), { x, y: 1.36, z: 56.2, ry: Math.PI });
        b.add('glass', rawBox(0.46, 0.28, 0.004), { x, y: 1.36, z: 56.22 });
        b.add('graphite', cyl(0.02, 0.05, 0.14, 8), { x, y: 1.16, z: 56.2 });
      }
      // wall screens (dead) and the two front windows (aurora outside)
      for (const zz of [55, 58.5]) {
        b.add('graphite', bevelBox(0.05, 0.9, 1.5, 0.01), { x: 36.03, y: 1.9, z: zz });
        b.add('glass', rawBox(0.006, 0.82, 1.42), { x: 36.06, y: 1.9, z: zz });
      }
      for (const x of [39, 43]) b.add('graphite', bevelBox(1.9, 1.3, 0.04, 0.01), { x, y: 2.1, z: 61.97 });
      done();
      const g = this.zg('lobby');
      const win = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.1), zoneGlow('lobby', AURORA, 0.9, 'always'));
      for (const x of [39, 43]) {
        const m = win.clone();
        m.position.set(x, 2.1, 61.94);
        m.rotation.y = Math.PI;
        g.add(m);
      }
      // mission posters with the generic emblem
      const poster = (title: string, sub: string, color: string, x: number, zz: number, ry: number) => {
        const p = canvasPlane(0.9, 1.25, 288, 400, (c) => {
          c.fillStyle = '#10161c';
          c.fillRect(0, 0, 288, 400);
          c.strokeStyle = color;
          c.lineWidth = 6;
          c.strokeRect(8, 8, 272, 384);
          drawEmblem(c, 144, 150, 88, color);
          c.fillStyle = '#e8e4d8';
          c.textAlign = 'center';
          c.font = '800 34px "Segoe UI", Arial, sans-serif';
          c.fillText(title, 144, 300);
          c.fillStyle = color;
          c.font = '600 17px "Segoe UI", Arial, sans-serif';
          c.fillText(sub, 144, 334);
          c.fillStyle = '#8a8f96';
          c.font = '500 13px "Segoe UI", Arial, sans-serif';
          c.fillText('KENNEDY RIDGE LAUNCH FACILITY', 144, 372);
        });
        p.position.set(x, 1.75, zz);
        p.rotation.y = ry;
        g.add(p);
      };
      poster('RELAY ONE', 'LUNAR SOUTH POLE  ·  ALWAYS ON', '#ff8a3c', 47.97, 55.0, -H);
      poster('FROST', 'HYDROGEN UPPER STAGE', '#4fc3f7', 47.97, 57.0, -H);
      poster('ASSEMBLY BAY 2', 'ONE STACK. ONE WINDOW.', '#e9b20a', 47.97, 59.0, -H);
      for (let i = 0; i < 4; i++) put('lobby', 'chair', chair, 37.0, 54.0 + i * 0.75, H, 0.5, 0.5, 0.9);
      this.colliders.push({ minX: 38.9, maxX: 43.2, minZ: 54.5, maxZ: 56.85, maxY: 1.1 });
    }
    // ---- locker room: lockers along two walls, a bench
    for (let i = 0; i < 3; i++) put('lockers', 'lockers', () => lockers(3), 41.1 + i * 1.3, 51.72, Math.PI, 1.3, 0.55, 2);
    for (let i = 0; i < 2; i++) put('lockers', 'lockers', () => lockers(3), 40.6, 47.4 + i * 1.3, H, 0.55, 1.3, 2);
    {
      const { b, done } = extra('lockers');
      b.add('grayGrime', bevelBox(2.2, 0.06, 0.4, 0.012), { x: 43.2, y: 0.45, z: 48.9 });
      for (const dx of [-0.9, 0.9]) b.add('graphite', bevelBox(0.06, 0.45, 0.36, 0.01), { x: 43.2 + dx, y: 0.225, z: 48.9 });
      b.add('safetyOrange', bevelBox(0.3, 0.12, 0.26, 0.03), { x: 42.6, y: 0.54, z: 48.9, ry: 0.4 });
      done();
      this.colliders.push({ minX: 42.1, maxX: 44.3, minZ: 48.7, maxZ: 49.1, maxY: 0.5 });
    }
    // ---- offices: desks with chairs, shelves, the whiteboard with the launch plan
    for (const [x, zz, ry] of [[42.0, 40.2, H], [42.0, 43.6, H], [45.8, 44.2, -H], [45.8, 40.6, -H]] as const) {
      put('offices', 'desk', desk, x, zz, ry, 0.8, 1.55, 0.8);
      put('offices', 'chair', chair, x + (ry > 0 ? 0.85 : -0.85), zz + 0.1, -ry + 0.3);
    }
    put('offices', 'shelf', shelf, 47.7, 42.4, -H, 0.55, 1.25, 2);
    put('offices', 'shelf', shelf, 44, 45.9, Math.PI, 1.25, 0.55, 2);
    {
      const g = this.zg('offices');
      const wb = canvasPlane(2.6, 1.3, 640, 320, (c) => {
        c.fillStyle = '#eef0ec';
        c.fillRect(0, 0, 640, 320);
        c.strokeStyle = '#1c4f6e';
        c.fillStyle = '#1c4f6e';
        c.lineWidth = 3;
        c.font = '700 26px "Segoe UI", Arial, sans-serif';
        c.fillText('LAUNCH PLAN  -  RELAY RESTART', 20, 36);
        // ascent curve, orbit, transfer ellipse to the Moon
        c.beginPath();
        c.arc(120, 220, 46, 0, Math.PI * 2);
        c.stroke();
        c.beginPath();
        c.ellipse(120, 220, 62, 62, 0, 0, Math.PI * 2);
        c.setLineDash([6, 5]);
        c.stroke();
        c.setLineDash([]);
        c.beginPath();
        c.ellipse(330, 220, 272, 86, 0, Math.PI, Math.PI * 2);
        c.stroke();
        c.beginPath();
        c.arc(560, 200, 16, 0, Math.PI * 2);
        c.stroke();
        c.font = '600 17px "Segoe UI", Arial, sans-serif';
        c.fillText('1  ORBIT > 140 km', 200, 250);
        c.fillText('2  TLI: burn prograde, ~3.1 km/s', 200, 276);
        c.fillText('3  < 40 000 km: TRANSMIT', 200, 302);
        c.fillStyle = '#b3261e';
        c.fillText('BELTS: do not linger!', 380, 110);
        c.fillText('2nd wave: T-40 min', 20, 70);
        c.strokeStyle = '#b3261e';
        c.strokeRect(372, 88, 190, 32);
      });
      wb.position.set(40.32, 1.55, 42);
      wb.rotation.y = H;
      g.add(wb);
      const { b, done } = extra('offices');
      b.add('brushedSteel', bevelBox(0.03, 1.4, 2.7, 0.006), { x: 40.315, y: 1.55, z: 42 });
      b.add('brushedSteel', bevelBox(0.08, 0.02, 2.4, 0.004), { x: 40.37, y: 0.87, z: 42 });
      // papers on the floor and desks
      for (let i = 0; i < 14; i++) b.add('enamelWhite', rawBox(0.21, 0.003, 0.29), { x: 41.2 + ((i * 1.93) % 6), y: i % 3 === 0 ? 0.755 : 0.003, z: 38.4 + ((i * 2.71) % 7), ry: i * 1.3 });
      // monitors: one alive on its UPS
      b.add('graphite', bevelBox(0.03, 0.34, 0.52, 0.006), { x: 41.75, y: 1.0, z: 40.2 });
      done();
      const mon = new THREE.Mesh(new THREE.PlaneGeometry(0.48, 0.3), zoneGlow('offices', 0x7fb8ff, 1.4, 'always'));
      mon.position.set(41.77, 1.0, 40.2);
      mon.rotation.y = H;
      g.add(mon);
    }
    // ---- server room: two rows of racks with a cold aisle, status LEDs blinking on battery
    {
      const { b, done } = extra('server');
      const g = this.zg('server');
      const leds = new GeoBatch();
      for (const x of [43.6, 46.7]) {
        for (let i = 0; i < 6; i++) {
          const zz = 29.4 + i * 1.15;
          b.add('graphite', bevelBox(0.9, 2.1, 1.05, 0.02), { x, y: 1.05, z: zz });
          b.add('darkMetal', rawBox(0.02, 1.9, 0.9), { x: x + (x < 45 ? 0.46 : -0.46), y: 1.05, z: zz });
          for (let k = 0; k < 9; k++) leds.add((i * 3 + k) % 4 === 0 ? 'a' : 'b', rawBox(0.012, 0.012, 0.03), { x: x + (x < 45 ? 0.475 : -0.475), y: 0.3 + k * 0.19, z: zz - 0.3 + ((k * 7 + i) % 5) * 0.14 });
        }
        this.colliders.push({ minX: x - 0.5, maxX: x + 0.5, minZ: 28.8, maxZ: 35.75 });
      }
      b.add('grating', rawBox(1.9, 0.02, 7.2), { x: 45.15, y: 0.01, z: 32.3 });
      done();
      g.add(leds.build((k) => (k === 'a' ? zoneGlow('server', 0xffa030, 3, 'always') : zoneGlow('server', 0x4f8cff, 3.5, 'always')), false));
    }
    // ---- break room: table, chairs, counter, vending machine with a dim panel
    {
      const { b, done } = extra('break');
      b.add('enamelWhite', cyl(0.6, 0.6, 0.04, 20), { x: 45.4, y: 0.74, z: 23.5 });
      b.add('graphite', cyl(0.05, 0.3, 0.72, 10), { x: 45.4, y: 0.36, z: 23.5 });
      b.add('trimGray', bevelBox(0.6, 0.9, 3.4, 0.02), { x: 47.68, y: 0.45, z: 25.0 });
      b.add('brushedSteel', bevelBox(0.64, 0.04, 3.44, 0.01), { x: 47.68, y: 0.92, z: 25.0 });
      b.add('enamelWhite', bevelBox(0.3, 0.34, 0.22, 0.03), { x: 47.7, y: 1.11, z: 25.8 });
      b.add('graphite', bevelBox(0.26, 0.3, 0.3, 0.03), { x: 47.7, y: 1.09, z: 23.9 });
      b.add('emergencyRed', bevelBox(0.9, 1.85, 0.8, 0.03), { x: 43.2, y: 0.925, z: 17.0 });
      b.add('graphite', rawBox(0.5, 1.2, 0.02), { x: 43.05, y: 1.15, z: 17.41 });
      for (let i = 0; i < 5; i++) b.add('enamelWhite', cyl(0.035, 0.035, 0.09, 8), { x: 45.1 + (i % 3) * 0.2, y: 0.8, z: 23.3 + (i % 2) * 0.3 });
      done();
      const g = this.zg('break');
      const vp = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.5), zoneGlow('break', 0x8fe0ff, 1.6, 'always'));
      vp.position.set(43.5, 1.2, 17.412);
      g.add(vp);
      this.colliders.push({ minX: 47.35, maxX: 48, minZ: 23.3, maxZ: 26.7, maxY: 1 }, { minX: 42.7, maxX: 43.7, minZ: 16.5, maxZ: 17.45 }, { minX: 44.85, maxX: 45.95, minZ: 22.95, maxZ: 24.05, maxY: 0.8 });
      for (const [dx, dz, ry] of [[-0.95, 0, H], [0.95, 0.1, -H], [0.1, 0.95, Math.PI]] as const) put('break', 'chair', chair, 45.4 + dx, 23.5 + dz, ry);
    }
    // ---- service hallway and maintenance corridor: crates, a cart of cable, floor wayfinding
    put('service', 'crate', () => crate(0.9), 50.2, 30.5, 0.2, 0.95, 0.95, 0.9);
    put('service', 'crate', () => crate(0.9), 50.25, 8.5, -0.1, 0.95, 0.95, 0.9);
    put('service', 'crate', () => crate(0.9), 48.8, -20.5, 0.3, 0.95, 0.95, 0.9);
    put('maint', 'crate', () => crate(0.7), 44.5, 13.85, 0.1, 0.75, 0.75, 0.7);
    // ---- control room: three console rows facing the window, the map table, the supervisor desk
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 4; i++) {
        const x = 32.0 + row * 2.1;
        const zz = WINDOW.z0 + 1.2 + i * 2.45;
        put('ctrl', 'console', consoleDesk, x, zz, H, 1.0, 1.6, 1.3, UP);
        put('ctrl', 'chair', chair, x + 0.95, zz, -H, 0, 0, 0, UP);
      }
    }
    {
      const g = this.zg('ctrl');
      const { b, done } = extra('ctrl');
      // window: mullions and sill (the glass is a separate transparent pane)
      const wz = (WINDOW.z0 + WINDOW.z1) / 2;
      const wl = WINDOW.z1 - WINDOW.z0;
      b.add('graphite', bevelBox(0.34, 0.08, wl + 0.2, 0.01), { x: 30.15, y: WINDOW.y0 - 0.04, z: wz });
      b.add('graphite', bevelBox(0.34, 0.08, wl + 0.2, 0.01), { x: 30.15, y: WINDOW.y1 + 0.04, z: wz });
      for (let i = 0; i <= 4; i++) b.add('graphite', bevelBox(0.32, WINDOW.y1 - WINDOW.y0, 0.07, 0.01), { x: 30.15, y: (WINDOW.y0 + WINDOW.y1) / 2, z: WINDOW.z0 + (wl * i) / 4 });
      b.add('brushedSteel', cyl(0.025, 0.025, wl, 8), { x: 30.55, y: UP + 0.95, z: wz, rx: H });
      // map table and supervisor desk at the back
      b.add('trimGraphite', bevelBox(1.6, 0.85, 2.4, 0.03), { x: 39.3, y: UP + 0.425, z: -24 });
      b.add('glass', rawBox(1.5, 0.02, 2.3), { x: 39.3, y: UP + 0.86, z: -24 });
      done();
      this.colliders.push({ minX: 38.45, maxX: 40.15, minZ: -25.25, maxZ: -22.75, minY: UP - 0.2, maxY: UP + 1 });
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(wl, WINDOW.y1 - WINDOW.y0), kitMaterial('glassClear'));
      glass.position.set(30.15, (WINDOW.y0 + WINDOW.y1) / 2, wz);
      glass.rotation.y = H;
      glass.castShadow = false;
      this.group.add(glass);
      const map = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 2.2), zoneGlow('ctrl', 0x4fc3f7, 1.2, 'lit'));
      map.rotation.x = -H;
      map.position.set(39.3, UP + 0.872, -24);
      g.add(map);
      // wall display: mission clock board (dead until power)
      const board = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 1.2), zoneGlow('ctrl', 0x58ff90, 0.8, 'lit'));
      board.position.set(40.28, UP + 2.2, -22);
      board.rotation.y = -H;
      g.add(board);
    }
    for (const [zone, i] of per) this.zg(zone).add(i.build(zone));

    // ---- wayfinding painted on the floors: yellow = the way in (to the control room), blue = power
    const lines = new GeoBatch();
    const seg = (m: string, x0: number, z0: number, x1: number, z1: number, y = 0.012) => {
      const w = Math.abs(x1 - x0) + 0.09;
      const d = Math.abs(z1 - z0) + 0.09;
      const q = new THREE.PlaneGeometry(w, d);
      lines.add(m, q, { rx: -Math.PI / 2, x: (x0 + x1) / 2, y, z: (z0 + z1) / 2 });
    };
    const path = (m: string, pts: Array<[number, number]>, y = 0.012) => {
      for (let i = 0; i < pts.length - 1; i++) seg(m, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], y);
    };
    path('lineYellow', [[46.5, 65], [46.5, 53.5], [46.8, 53.5], [46.8, 49], [43, 49], [43, 45.2], [46, 45.2], [46, 36.5], [45.5, 36.5], [45.5, 22], [49.5, 22], [49.5, -31.8], [47.4, -31.8]]);
    path('lineYellow', [[42.2, -31.8], [37.6, -31.8], [37.6, -16.3], [30.4, -16.3]], UP + 0.012);
    path('lineBlue', [[49.2, 21.5], [49.2, 14.55], [33.5, 14.55], [33.5, 15.6]]);
    path('lineWhite', [[49.8, 14], [49.8, 1.2], [48.4, 1.2]]);
    path('lineWhite', [[-30.4, -4], [-40.3, -4], [-40.3, -11.6]]);
    path('lineWhite', [[-37.7, -4], [-37.7, 3.6]]);
    const lg = lines.build(mat, false);
    lg.traverse((o) => (o.receiveShadow = true));
    this.group.add(lg);
    // floor words at the junctions
    const word = (text: string, x: number, zz: number, ry: number, color = '#e9b20a', y = 0.014) => {
      const a = paintAspect(text, color);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.3 * a, 0.3), worldMaterial(`paint:${text}|${color}`));
      m.rotation.set(-Math.PI / 2, 0, ry);
      m.position.set(x, y, zz);
      this.group.add(m);
    };
    word('CONTROL ROOM', 49.9, 10, Math.PI / 2);
    word('POWER', 49.0, 17.5, Math.PI / 2, '#2f8fc0');
    word('LAB', 50.2, 4, Math.PI / 2, '#e8ebee');
    word('ASSEMBLY', 38.4, -17.4, 0, '#e9b20a', UP + 0.014);
  }

  // ------------------------------------------------------------------ queries
  /** Walkable rectangles of the wing for a player with feet at `feetY`. */
  walkRects(r: number, feetY: number): Rect[] {
    const out: Rect[] = [];
    const near = (y0: number, y1: number) => feetY > y0 - 0.9 && feetY < y1 + 0.9;
    for (const zn of WING) {
      const y1 = zn.id === 'stairE' ? UP : zn.y0;
      const y0 = zn.id === 'stairE' ? 0 : zn.y0;
      if (!near(y0, y1)) continue;
      out.push({ minX: zn.x0 + r, maxX: zn.x1 - r, minZ: zn.z0 + r, maxZ: zn.z1 - r });
    }
    for (const d of this.doors) {
      if (d.open < 0.75 || !near(d.def.y, d.def.y)) continue;
      const w = (d.def.arch ?? DOOR_W) / 2 - r - 0.02;
      const dd = 0.15 + r + 0.3;
      if (d.def.axis === 'x') out.push({ minX: d.def.c - w, maxX: d.def.c + w, minZ: d.def.at - dd, maxZ: d.def.at + dd });
      else out.push({ minX: d.def.at - dd, maxX: d.def.at + dd, minZ: d.def.c - w, maxZ: d.def.c + w });
    }
    return out;
  }

  /** Floor height under a point, or null when the wing has nothing there. */
  groundAt(x: number, zz: number, feetY: number): number | null {
    const S = VSTAIR;
    // VAB stair: only for someone who is on it (the floor below belongs to the hall)
    if (x > S.x0 - 0.05 && x < 30.35 && zz > S.landZ0 && zz <= S.zTop && feetY > UP - 1.2) return UP;
    if (x > S.x0 && x < S.x1 && zz > S.zTop && zz < S.zBot) {
      const y = UP * (1 - (zz - S.zTop) / (S.zBot - S.zTop));
      if (feetY > y - 0.6) return y;
    }
    for (const zn of WING) {
      if (x < zn.x0 - 0.3 || x > zn.x1 + 0.3 || zz < zn.z0 - 0.3 || zz > zn.z1 + 0.3) continue;
      if (zn.id === 'ctrl') return UP;
      if (zn.id === 'stairE') return UP * THREE.MathUtils.clamp((ESTAIR.xBot - x) / (ESTAIR.xBot - ESTAIR.xTop), 0, 1);
    }
    return null;
  }

  /** Zone geometry is only drawn for zones the player can see into. */
  setVisible(ids: Set<string>): void {
    for (const [id, g] of this.zoneGroups) g.visible = ids.has(id);
  }

  update(dt: number, p: THREE.Vector3): void {
    for (const d of this.doors) d.update(dt, p.x, p.z, p.y);
  }
}
