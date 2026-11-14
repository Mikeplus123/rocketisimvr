/** Assembles the whole hangar scene and answers collision / ground queries. */
import * as THREE from 'three';
import { CONFIG, type Quality } from '../config';
import type { Cylinder, PhysicsEnv, Solid } from '../building/loosePhysics';
import { materials } from '../parts/materials';
import { worldMaterial } from './worldMaterials';
import type { InteractionSystem } from '../player/interaction';
import { boxAt, resolveBox, resolveCircle, type BoxCollider, type CircleCollider } from './colliders';
import { Elevator } from './elevator';
import { buildEnvironment } from './environment';
import { buildHangar, sideWallColliders, type Crane, type HangarDoors } from './hangar';
import { FacilityRooms, type Rect } from '../facility/rooms';
import { buildAuroraSky, type AuroraSky } from '../field/aurora';
import { LaunchConsole } from './launchConsole';
import { setupLighting, type Lighting } from './lighting';
import { buildMount } from './mount';
import { buildProps } from './props';
import { buildTerminal } from './terminal';
import { SurfaceProbe } from './surfaces';
import type { WalkWorld } from '../player/controller';
import type { Surface } from '../core/storyAudio';
import { LightRig } from './lightRig';
import { ZONES, zoneAt, zoneById, type Zone } from '../facility/zones';
import { DOOR_W, ROOM_LIST, VAB_HALF_W } from '../facility/layout';
import { Wing, WINDOW } from '../facility/wing';

/** A doorway between two zones: lights and the flashlight bounce pass through it while it is open. */
export interface Portal {
  a: string;
  b: string;
  /** 'z' = the wall runs along z (constant x = at), 'x' = runs along x (constant z = at). */
  axis: 'x' | 'z';
  at: number;
  c0: number;
  c1: number;
  y0: number;
  y1: number;
  open: () => number;
}

/** What the flashlight beam hits (analytic: zone boxes + colliders, no mesh raycast). */
export interface BeamHit {
  dist: number;
  nx: number;
  ny: number;
  nz: number;
  color: number;
}

export class World implements WalkWorld {
  readonly surfaces = new SurfaceProbe();
  readonly crane: Crane;
  readonly elevator: Elevator;
  readonly lighting: Lighting;
  readonly doors: HangarDoors;
  readonly mount: THREE.Group;
  readonly launchConsole: LaunchConsole;
  readonly rooms: FacilityRooms;
  readonly rig: LightRig;
  /** Entry wing and personnel corridors (story). */
  readonly wing: Wing;
  readonly portals: Portal[] = [];
  private colliders: BoxCollider[] = [];
  /** Story-only props (crane booth, status board, cart consoles). */
  private storyColliders: BoxCollider[] = [];
  private envGroup: THREE.Group;
  private aurora: AuroraSky;
  private story = false;
  private solidCache: Solid[] | null = null;
  /** Extra round obstacles (loose parts) near the given feet height. */
  circles: (feetY: number) => CircleCollider[] = () => [];

  constructor(
    scene: THREE.Scene, renderer: THREE.WebGLRenderer, interaction: InteractionSystem,
    onOpenShop: () => void, onLaunch: () => void,
  ) {
    this.lighting = setupLighting(scene, renderer);
    this.envGroup = buildEnvironment();
    scene.add(this.envGroup);
    this.aurora = buildAuroraSky(0.8);
    this.aurora.mesh.visible = false;
    scene.add(this.aurora.mesh);
    this.rig = new LightRig(scene);
    this.wing = new Wing();
    scene.add(this.wing.group);
    this.wing.interactables.forEach((i) => interaction.add(i));
    for (const d of this.wing.doors) {
      const half = (d.def.arch ?? 1.1) / 2;
      this.portals.push({ a: d.def.a, b: d.def.b, axis: d.def.axis, at: d.def.at, c0: d.def.c - half, c1: d.def.c + half, y0: d.def.y, y1: d.def.y + 2.2, open: () => d.open });
    }
    // the control room window: always "open" for light and sight
    this.portals.push({ a: 'vab', b: 'ctrl', axis: 'z', at: 30.15, c0: WINDOW.z0, c1: WINDOW.z1, y0: WINDOW.y0, y1: WINDOW.y1, open: () => 1 });
    this.rooms = new FacilityRooms();
    scene.add(this.rooms.group);
    for (const r of ROOM_LIST) {
      const door = this.rooms.doors[r.id];
      this.portals.push({
        a: 'vab', b: r.id, axis: 'z', at: r.side * VAB_HALF_W, c0: r.doorZ - DOOR_W / 2, c1: r.doorZ + DOOR_W / 2, y0: 0, y1: r.doorH,
        open: () => (door ? door.open : 0.28),
      });
    }
    this.colliders.push(...this.rooms.colliders, ...sideWallColliders());
    for (const m of this.rooms.metalMeshes) this.surfaces.tag(m, 'metal');
    for (const c of Object.values(this.rooms.carts)) this.surfaces.tag(c!.group, 'metal');

    const hangar = buildHangar();
    this.crane = hangar.crane;
    this.doors = hangar.doors;
    scene.add(hangar.group);

    this.mount = buildMount();
    scene.add(this.mount);
    const m = CONFIG.world.mount;
    this.colliders.push(boxAt(m.x, m.z, m.size + 0.2, m.size + 0.2, m.height));

    const props = buildProps();
    scene.add(props.group);
    this.colliders.push(...props.colliders);

    this.elevator = new Elevator();
    scene.add(this.elevator.group);
    this.elevator.interactables.forEach((i) => interaction.add(i));

    const terminal = buildTerminal(onOpenShop);
    scene.add(terminal.group);
    interaction.add(terminal.interactable);
    const t = CONFIG.world.terminal;
    this.colliders.push(boxAt(t.x, t.z, 1.5, 1.3, 1.6));

    this.launchConsole = new LaunchConsole(onLaunch);
    scene.add(this.launchConsole.group);
    interaction.add(this.launchConsole.interactable);
    const lc = CONFIG.world.launchConsole;
    this.colliders.push(boxAt(lc.x, lc.z, 1.5, 1.3, 1.6));
  }

  /** Extra solid (story props: status board, cart consoles). */
  addCollider(x: number, z: number, w: number, d: number, maxY?: number): void {
    this.storyColliders.push(boxAt(x, z, w, d, maxY));
    this.solidCache = null;
  }

  applyQuality(q: Quality): void {
    this.lighting.applyQuality(q);
  }

  /** Story: night outside (aurora), dark VAB, emergency lighting. Sandbox: daylight. */
  setStory(on: boolean): void {
    this.story = on;
    this.solidCache = null;
    this.lighting.setStory(on);
    (this.envGroup.children[0] as THREE.Object3D).visible = !on;
    this.aurora.mesh.visible = on;
    this.rig.setActive(on);
    this.wing.group.visible = on;
    this.doors.shut = on;
    this.doors.set(0);
    const lamp = materials().lampGlow as THREE.MeshStandardMaterial;
    lamp.emissiveIntensity = on ? 0 : 3.2;
    const win = worldMaterialRef('window');
    win.emissiveIntensity = on ? 0.05 : 1.25;
    if (!on) for (const d of Object.values(this.rooms.doors)) d!.target = 0;
  }

  get storyMode(): boolean {
    return this.story;
  }

  /** Story: the VAB lights circuit (0..1, with flicker applied by the caller). */
  setVabPower(k: number): void {
    this.lighting.setVab(k);
    const lamp = materials().lampGlow as THREE.MeshStandardMaterial;
    lamp.emissiveIntensity = 3.2 * k;
  }

  private revealT = -1;
  /** The control room reveal has played (set from the save). */
  revealed = false;
  onReveal: (() => void) | null = null;

  /** Something big moves in the hall (crane seated): refresh the hall shadow map every frame. */
  shadowFast = false;

  /** Ids of the zones the player can see into this frame. */
  visibleIds = new Set<string>();

  /** Zone of a point (the VAB when in doubt). */
  zoneOf(p: { x: number; y: number; z: number }): Zone {
    return zoneAt(p.x, p.z, p.y) ?? ZONES[0];
  }

  /** The player's zone first, then every zone behind an open doorway of it. */
  visibleZones(own: Zone): Zone[] {
    const out = [own];
    // two doorways deep (a room seen through a corridor)
    for (let depth = 0, from = 0; depth < 2; depth++) {
      const end = out.length;
      for (let i = from; i < end; i++) {
        const zn = out[i];
        for (const pt of this.portals) {
          if (pt.a !== zn.id && pt.b !== zn.id) continue;
          if (pt.open() < 0.03) continue;
          const other = zoneById(pt.a === zn.id ? pt.b : pt.a);
          if (other && !out.includes(other)) out.push(other);
        }
      }
      from = end;
    }
    return out;
  }

  /** Story lights: assigns the pooled lights and the ambient fill for where the player is. */
  updateLights(dt: number, time: number, p: THREE.Vector3, lit: (z: Zone) => number, circuit: (id: string) => number): void {
    const own = this.zoneOf(p);
    const visible = this.visibleZones(own);
    this.visibleIds = new Set(visible.map((v) => v.id));
    this.wing.setVisible(this.visibleIds);
    this.wing.update(dt, p);
    // the reveal: the first time the player stands in the control room the aurora flares over the hall
    if (own.id === 'ctrl' && this.revealT < 0 && !this.revealed) {
      this.revealT = 0;
      this.revealed = true;
      this.onReveal?.();
    }
    if (this.revealT >= 0) {
      this.revealT += dt;
      const k = this.revealT < 14 ? Math.sin(Math.min(1, this.revealT / 14) * Math.PI) ** 0.6 * (0.8 + 0.2 * Math.sin(time * 1.7)) : 0;
      this.lighting.setAurora(k);
      worldMaterialRef('window').emissiveIntensity = 0.05 + 0.9 * k;
      if (this.revealT >= 14) this.revealT = -1;
    }
    this.rig.update(dt, time, p, own, visible, lit, circuit);
    // the hall's map follows the crane / rollout quickly, otherwise a few times a second
    this.lighting.tickShadow(this.shadowFast);
    this.lighting.setAmbient(this.rig.ambient.intensity, this.rig.ambient.sky);
  }

  /**
   * What a ray hits, for the flashlight bounce and its near-field dimming:
   * floor / ceiling / walls of the zone (continuing through open doorways) and box colliders.
   */
  beam(o: THREE.Vector3, d: THREE.Vector3, max = 40): BeamHit | null {
    let zone = this.zoneOf({ x: o.x, y: o.y - 1, z: o.z });
    let ox = o.x;
    let oy = o.y;
    let oz = o.z;
    let travelled = 0;
    for (let hop = 0; hop < 4; hop++) {
      let t = max - travelled;
      let nx = 0;
      let ny = 0;
      let nz = 0;
      let color = zone.tint;
      let wall = '';
      const tryT = (tt: number, x: number, y: number, z: number, c: number, w: string) => {
        if (tt > 0.001 && tt < t) {
          t = tt;
          nx = x;
          ny = y;
          nz = z;
          color = c;
          wall = w;
        }
      };
      if (d.y < -1e-4) tryT((zone.y0 - oy) / d.y, 0, 1, 0, 0x6a6c6e, '');
      if (d.y > 1e-4) tryT((zone.y0 + zone.h - oy) / d.y, 0, -1, 0, zone.tint, '');
      if (d.x < -1e-4) tryT((zone.x0 - ox) / d.x, 1, 0, 0, zone.tint, 'x');
      if (d.x > 1e-4) tryT((zone.x1 - ox) / d.x, -1, 0, 0, zone.tint, 'x');
      if (d.z < -1e-4) tryT((zone.z0 - oz) / d.z, 0, 0, 1, zone.tint, 'z');
      if (d.z > 1e-4) tryT((zone.z1 - oz) / d.z, 0, 0, -1, zone.tint, 'z');
      // props
      const top = zone.y0 + zone.h;
      const lists = this.story ? [this.colliders, this.storyColliders, this.wing.colliders] : [this.colliders];
      for (const list of lists) {
        for (const c of list) {
          const y1 = Math.min(c.maxY ?? top, top);
          const hit = rayBox(ox, oy, oz, d, c.minX, c.minY ?? 0, c.minZ, c.maxX, y1, c.maxZ);
          if (hit && hit.t < t) {
            t = hit.t;
            nx = hit.nx;
            ny = hit.ny;
            nz = hit.nz;
            color = 0x7a7d80;
            wall = '';
          }
        }
      }
      if (t >= max - travelled) return null;
      const hx = ox + d.x * t;
      const hy = oy + d.y * t;
      const hz = oz + d.z * t;
      if (wall) {
        // through an open doorway? continue in the next zone
        const w = wall;
        const id = zone.id;
        const pt = this.portals.find((q) => {
          if (q.a !== id && q.b !== id) return false;
          if (q.open() < 0.5) return false;
          const along = q.axis === 'z' ? hz : hx;
          const across = q.axis === 'z' ? hx : hz;
          return (w === 'x') === (q.axis === 'z') && Math.abs(across - q.at) < 0.8 && along > q.c0 && along < q.c1 && hy > q.y0 && hy < q.y1;
        });
        const next = pt ? zoneById(pt.a === id ? pt.b : pt.a) : undefined;
        if (next) {
          travelled += t + 0.7;
          ox = hx + d.x * 0.7;
          oy = hy + d.y * 0.7;
          oz = hz + d.z * 0.7;
          zone = next;
          continue;
        }
      }
      return { dist: travelled + t, nx, ny, nz, color };
    }
    return null;
  }

  groundAt(x: number, z: number, feetY: number): number {
    let g = this.elevator.groundAt(x, z, feetY);
    if (this.story) {
      const w = this.wing.groundAt(x, z, feetY);
      if (w !== null) g = w;
    }
    // step-up: low props (<= stepUp above the feet) are stood on
    const up = CONFIG.player.stepUp;
    for (const c of this.solidBoxes()) {
      if (c.maxY === undefined || c.maxY <= g || c.maxY - feetY > up + 0.02) continue;
      if (x > c.minX && x < c.maxX && z > c.minZ && z < c.maxZ) g = c.maxY;
    }
    return g;
  }

  private solidBoxes(): BoxCollider[] {
    return this.story ? [...this.colliders, ...this.storyColliders, ...this.wing.colliders] : this.colliders;
  }

  /** True when the capsule at `p` overlaps no collider it should be blocked by. */
  private free(p: { x: number; z: number }, feetY: number, r: number): boolean {
    const up = CONFIG.player.stepUp;
    for (const c of this.solidBoxes()) {
      if (!blocks(c, feetY, up)) continue;
      const cx = Math.max(c.minX, Math.min(p.x, c.maxX));
      const cz = Math.max(c.minZ, Math.min(p.z, c.maxZ));
      if ((p.x - cx) ** 2 + (p.z - cz) ** 2 < (r - 0.01) ** 2) return false;
    }
    return true;
  }

  rideDy(p: THREE.Vector3, onPlatform: boolean): number {
    const el = this.elevator;
    if (onPlatform || (el.lastDy !== 0 && el.inside(p.x, p.z) && Math.abs(p.y - (el.deckY() - el.lastDy)) < 0.05)) return el.lastDy;
    return 0;
  }

  onPlatform(p: THREE.Vector3): boolean {
    return this.elevator.standsOn(p.x, p.z, p.y);
  }

  surfaceAt(p: THREE.Vector3): Surface {
    if (this.elevator.inside(p.x, p.z) && p.y > 0.05) return 'metal';
    return this.surfaces.at(p, 'concrete');
  }

  /** Keeps the player inside the hangar and out of solid objects. */
  constrain(p: { x: number; z: number }, feetY: number): void {
    const r = CONFIG.player.radius;
    const H = CONFIG.world.hangar;
    const el = this.elevator;
    if (el.raised && el.standsOn(p.x, p.z, feetY)) {
      // riding: railings, loose parts on the deck, and the deck edge
      for (let pass = 0; pass < 2; pass++) {
        for (const c of el.railBoxes()) resolveBox(p, r, c);
        for (const c of this.circles(feetY)) resolveCircle(p, r, c);
        el.constrain(p, r);
      }
      return;
    }
    const rails = el.railBoxes();
    const deckBottom = el.deckY() - 0.35;
    for (let pass = 0; pass < 2; pass++) {
      for (const c of this.solidBoxes()) if (blocks(c, feetY, CONFIG.player.stepUp)) resolveBox(p, r, c);
      for (const c of el.colliders) if (c.maxY === undefined || feetY < c.maxY) resolveBox(p, r, c);
      // railings when walking around / onto the parked deck
      // (the low toe board on the open side can be stepped over)
      for (const c of rails) if (c.maxY! - feetY > CONFIG.player.stepHeight && feetY > c.maxY! - 3) resolveBox(p, r, c);
      // never walk into the slab of a raised deck from below
      if (el.raised && feetY < deckBottom && feetY + CONFIG.player.eyeHeight + 0.1 > deckBottom) {
        const e = CONFIG.world.elevator;
        resolveBox(p, r, { minX: e.x - e.width / 2, maxX: e.x + e.width / 2, minZ: e.z - e.depth / 2, maxZ: e.z + e.depth / 2 });
      }
      for (const c of this.circles(feetY)) resolveCircle(p, r, c);
    }
    // walkable area: the VAB, the front door gap, the rooms and their open doorways
    const half = CONFIG.world.doorGap / 2 - 0.9;
    const rects: Rect[] = [
      { minX: -H.halfWidth + 0.7, maxX: H.halfWidth - 0.7, minZ: -H.halfLength + 0.7, maxZ: H.halfLength - 0.7 },
      ...this.rooms.walkRects(r),
    ];
    if (this.story) rects.push(...this.wing.walkRects(r, feetY));
    // sandbox: the big doors stand open
    if (!this.story) rects.push({ minX: -half, maxX: half, minZ: H.halfLength - 2, maxZ: H.halfLength + 5 });
    clampToRects(p, rects);
    // never stuck: still inside something -> nearest free spot along the shortest axis
    if (!this.free(p, feetY, r)) {
      const ox = p.x;
      const oz = p.z;
      search: for (let d = 0.05; d <= 3; d += 0.05) {
        for (const [dx, dz] of [[d, 0], [-d, 0], [0, d], [0, -d]]) {
          p.x = ox + dx;
          p.z = oz + dz;
          const q = { x: p.x, z: p.z };
          clampToRects(q, rects);
          if (q.x === p.x && q.z === p.z && this.free(p, feetY, r)) break search;
        }
        p.x = ox;
        p.z = oz;
      }
    }
  }

  /** Collision world for loose parts and the held part. `cylinders` = the rocket. */
  physicsEnv(cylinders: Cylinder[]): PhysicsEnv {
    const H = CONFIG.world.hangar;
    if (!this.solidCache) {
      const tall = CONFIG.world.hangar.height;
      this.solidCache = [
        ...[...this.colliders, ...(this.story ? this.storyColliders : [])].map((c) => ({ minX: c.minX, maxX: c.maxX, minZ: c.minZ, maxZ: c.maxZ, minY: 0, maxY: c.maxY ?? tall })),
        // the assembly tower body
        { ...this.elevator.colliders[0], minY: 0, maxY: tall },
      ];
    }
    return {
      solids: this.solidCache,
      cylinders,
      platform: this.elevator.physicsPlatform(),
      bounds: { minX: -50.3, maxX: 48.3, minZ: -H.halfLength + 0.3, maxZ: H.halfLength - 0.3 },
    };
  }

  update(dt: number, time: number): void {
    this.crane.update(dt);
    this.elevator.update(dt);
    this.rooms.update(dt);
    if (this.story) this.aurora.update(time);
    // slow rotating-beacon pulse
    const beacon = materials().beacon as THREE.MeshStandardMaterial;
    beacon.emissiveIntensity = 1.2 + 3.2 * Math.max(0, Math.sin(time * 3.2)) ** 2;
  }
}

/** Keeps a point inside the union of rectangles (nearest rectangle when outside all). */
function clampToRects(p: { x: number; z: number }, rects: Rect[]): void {
  let best: { x: number; z: number } | null = null;
  let bestD = Infinity;
  for (const r of rects) {
    if (r.minX > r.maxX || r.minZ > r.maxZ) continue;
    const x = Math.min(r.maxX, Math.max(r.minX, p.x));
    const z = Math.min(r.maxZ, Math.max(r.minZ, p.z));
    const d = (x - p.x) ** 2 + (z - p.z) ** 2;
    if (d === 0) return;
    if (d < bestD) {
      bestD = d;
      best = { x, z };
    }
  }
  if (best) {
    p.x = best.x;
    p.z = best.z;
  }
}

function worldMaterialRef(key: string): THREE.MeshStandardMaterial {
  return worldMaterial(key) as THREE.MeshStandardMaterial;
}

/** Ray against an axis-aligned box (slab test). Returns the entry distance and face normal. */
function rayBox(
  ox: number, oy: number, oz: number, d: THREE.Vector3,
  x0: number, y0: number, z0: number, x1: number, y1: number, z1: number,
): { t: number; nx: number; ny: number; nz: number } | null {
  let tmin = -Infinity;
  let tmax = Infinity;
  let axis = 0;
  let sign = 0;
  const o = [ox, oy, oz];
  const dir = [d.x, d.y, d.z];
  const lo = [x0, y0, z0];
  const hi = [x1, y1, z1];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(dir[i]) < 1e-6) {
      if (o[i] < lo[i] || o[i] > hi[i]) return null;
      continue;
    }
    let t1 = (lo[i] - o[i]) / dir[i];
    let t2 = (hi[i] - o[i]) / dir[i];
    let s = -1;
    if (t1 > t2) {
      [t1, t2] = [t2, t1];
      s = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      axis = i;
      sign = s;
    }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  if (tmin <= 0.001) return null;
  return { t: tmin, nx: axis === 0 ? sign : 0, ny: axis === 1 ? sign : 0, nz: axis === 2 ? sign : 0 };
}

/** A box blocks the capsule unless it is above the head / below an upper floor, or low enough to step onto. */
function blocks(c: BoxCollider, feetY: number, stepUp: number): boolean {
  if (c.minY !== undefined && feetY <= c.minY) return false;
  if (c.maxY === undefined) return true;
  return feetY < c.maxY && c.maxY - feetY > stepUp;
}
