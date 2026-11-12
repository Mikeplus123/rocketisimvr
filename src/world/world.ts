/** Assembles the whole hangar scene and answers collision / ground queries. */
import * as THREE from 'three';
import { CONFIG, type Quality } from '../config';
import type { Cylinder, PhysicsEnv, Solid } from '../building/loosePhysics';
import { materials } from '../parts/materials';
import type { InteractionSystem } from '../player/interaction';
import { boxAt, resolveBox, resolveCircle, type BoxCollider, type CircleCollider } from './colliders';
import { Elevator } from './elevator';
import { buildEnvironment } from './environment';
import { buildHangar, type Crane, type HangarDoors } from './hangar';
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
  private colliders: BoxCollider[] = [];
  private solidCache: Solid[] | null = null;
  /** Extra round obstacles (loose parts) near the given feet height. */
  circles: (feetY: number) => CircleCollider[] = () => [];

  constructor(
    scene: THREE.Scene, renderer: THREE.WebGLRenderer, interaction: InteractionSystem,
    onOpenShop: () => void, onLaunch: () => void,
  ) {
    this.lighting = setupLighting(scene, renderer);
    scene.add(buildEnvironment());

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

  applyQuality(q: Quality): void {
    this.lighting.applyQuality(q);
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
    p.x = Math.min(H.halfWidth - 0.7, Math.max(-H.halfWidth + 0.7, p.x));
    const inDoor = Math.abs(p.x) < CONFIG.world.doorGap / 2 - 0.9;
    p.z = Math.min(inDoor ? H.halfLength + 5 : H.halfLength - 0.7, Math.max(-H.halfLength + 0.7, p.z));
  }

  /** Collision world for loose parts and the held part. `cylinders` = the rocket. */
  physicsEnv(cylinders: Cylinder[]): PhysicsEnv {
    const H = CONFIG.world.hangar;
    if (!this.solidCache) {
      const tall = CONFIG.world.hangar.height;
      this.solidCache = [
        ...this.colliders.map((c) => ({ minX: c.minX, maxX: c.maxX, minZ: c.minZ, maxZ: c.maxZ, minY: 0, maxY: c.maxY ?? tall })),
        // the assembly tower body
        { ...this.elevator.colliders[0], minY: 0, maxY: tall },
      ];
    }
    return {
      solids: this.solidCache,
      cylinders,
      platform: this.elevator.physicsPlatform(),
      bounds: { minX: -H.halfWidth + 0.3, maxX: H.halfWidth - 0.3, minZ: -H.halfLength + 0.3, maxZ: H.halfLength - 0.3 },
    };
  }

  update(dt: number, time: number): void {
    this.crane.update(dt);
    this.elevator.update(dt);
    // slow rotating-beacon pulse
    const beacon = materials().beacon as THREE.MeshStandardMaterial;
    beacon.emissiveIntensity = 1.2 + 3.2 * Math.max(0, Math.sin(time * 3.2)) ** 2;
  }
}
