/** Assembles the whole hangar scene and answers collision / ground queries. */
import * as THREE from 'three';
import { CONFIG, type Quality } from '../config';
import { materials } from '../parts/materials';
import type { InteractionSystem } from '../player/interaction';
import { boxAt, resolveBox, resolveCircle, type BoxCollider, type CircleCollider } from './colliders';
import { Elevator } from './elevator';
import { buildEnvironment } from './environment';
import { buildHangar, type Crane } from './hangar';
import { setupLighting, type Lighting } from './lighting';
import { buildMount } from './mount';
import { buildProps } from './props';
import { buildTerminal } from './terminal';

export class World {
  readonly crane: Crane;
  readonly elevator: Elevator;
  readonly lighting: Lighting;
  private colliders: BoxCollider[] = [];
  /** Extra round obstacles (loose parts standing on the floor). */
  circles: () => CircleCollider[] = () => [];

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, interaction: InteractionSystem, onOpenShop: () => void) {
    this.lighting = setupLighting(scene, renderer);
    scene.add(buildEnvironment());

    const hangar = buildHangar();
    this.crane = hangar.crane;
    scene.add(hangar.group);

    scene.add(buildMount());
    const m = CONFIG.world.mount;
    this.colliders.push(boxAt(m.x, m.z, m.size + 0.2, m.size + 0.2));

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
    this.colliders.push(boxAt(t.x, t.z, 1.5, 1.3));
  }

  applyQuality(q: Quality): void {
    this.lighting.applyQuality(q);
  }

  groundAt(x: number, z: number, feetY: number): number {
    return this.elevator.groundAt(x, z, feetY);
  }

  /** Keeps the player inside the hangar and out of solid objects. */
  constrain(p: { x: number; z: number }, feetY: number): void {
    const r = CONFIG.player.radius;
    const H = CONFIG.world.hangar;
    const riding = this.elevator.height > 0.05 && Math.abs(feetY - this.elevator.deckY()) < 0.5;
    if (riding) {
      this.elevator.constrain(p, feetY);
      return;
    }
    for (let pass = 0; pass < 2; pass++) {
      for (const c of this.colliders) if (c.maxY === undefined || feetY < c.maxY) resolveBox(p, r, c);
      for (const c of this.elevator.colliders) if (c.maxY === undefined || (this.elevator.height < 0.3 && feetY < c.maxY)) resolveBox(p, r, c);
      for (const c of this.circles()) resolveCircle(p, r, c);
    }
    p.x = Math.min(H.halfWidth - 0.7, Math.max(-H.halfWidth + 0.7, p.x));
    const inDoor = Math.abs(p.x) < H.doorWidth / 2 - 0.9;
    p.z = Math.min(inDoor ? H.halfLength + 5 : H.halfLength - 0.7, Math.max(-H.halfLength + 0.7, p.z));
  }

  update(dt: number, time: number): void {
    this.crane.update(dt);
    this.elevator.update(dt);
    // slow rotating-beacon pulse
    const beacon = materials().beacon as THREE.MeshStandardMaterial;
    beacon.emissiveIntensity = 1.2 + 3.2 * Math.max(0, Math.sin(time * 3.2)) ** 2;
  }
}
