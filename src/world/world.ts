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

export class World implements WalkWorld {
  readonly surfaces = new SurfaceProbe();
  readonly crane: Crane;
  readonly elevator: Elevator;
  readonly lighting: Lighting;
  readonly doors: HangarDoors;
  readonly mount: THREE.Group;
  readonly launchConsole: LaunchConsole;
  readonly rooms: FacilityRooms;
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
    this.rooms = new FacilityRooms();
    scene.add(this.rooms.group);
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
    for (const l of this.rooms.vabEmergency) l.intensity = on ? 4 : 0;
    const lamp = materials().lampGlow as THREE.MeshStandardMaterial;
    lamp.emissiveIntensity = on ? 0 : 3.2;
    const win = worldMaterialRef('window');
    win.emissiveIntensity = on ? 0.05 : 1.25;
    if (!on) {
      for (const id of Object.keys(this.rooms.roomLights) as Array<keyof FacilityRooms['roomLights']>) {
        this.rooms.roomLights[id].intensity = 0;
        this.rooms.roomPanels[id].emissiveIntensity = 0;
      }
      for (const d of Object.values(this.rooms.doors)) d!.target = 0;
    }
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

  groundAt(x: number, z: number, feetY: number): number {
    return this.elevator.groundAt(x, z, feetY);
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
      for (const c of this.colliders) if (c.maxY === undefined || feetY < c.maxY) resolveBox(p, r, c);
      if (this.story) for (const c of this.storyColliders) if (c.maxY === undefined || feetY < c.maxY) resolveBox(p, r, c);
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
      { minX: -half, maxX: half, minZ: H.halfLength - 2, maxZ: H.halfLength + 5 },
      ...this.rooms.walkRects(r),
    ];
    clampToRects(p, rects);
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
