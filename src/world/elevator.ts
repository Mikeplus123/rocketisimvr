/**
 * Assembly tower with an elevator work platform. Step on, look at the
 * hologram arrows on the console and hold E to ride up or down.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import { GeoBatch, box, cyl, xform } from '../parts/geo';
import { makeHoloScreenMaterial } from '../parts/hologram';
import { makeCanvas } from '../parts/textures';
import type { Interactable } from '../player/interaction';
import type { Platform } from '../building/loosePhysics';
import { boxAt, type BoxCollider } from './colliders';
import { tileUV, worldMaterial } from './worldMaterials';

const DECK = 0.28; // deck surface height above the floor when parked

function arrowTexture(up: boolean): THREE.Texture {
  const [c, ctx] = makeCanvas(128, 128);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = CONFIG.colors.holoCss;
  ctx.fillStyle = CONFIG.colors.holoCss;
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 112, 112);
  ctx.beginPath();
  if (up) {
    ctx.moveTo(64, 28);
    ctx.lineTo(100, 84);
    ctx.lineTo(28, 84);
  } else {
    ctx.moveTo(64, 100);
    ctx.lineTo(100, 44);
    ctx.lineTo(28, 44);
  }
  ctx.closePath();
  ctx.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Elevator {
  readonly group = new THREE.Group();
  private platform = new THREE.Group();
  private gate: THREE.Object3D;
  /** Height the platform has been raised (0 .. max). */
  height = 0;
  private velocity = 0;
  private command = 0;
  /** Height change during the last update (carries riders and parts). */
  lastDy = 0;
  readonly interactables: Interactable[] = [];
  readonly colliders: BoxCollider[] = [];
  private readonly e = CONFIG.world.elevator;

  constructor() {
    const t = CONFIG.world.tower;
    const e = this.e;
    const top = CONFIG.elevator.maxHeight + 5;

    // ---- tower lattice
    const b = new GeoBatch();
    const hw = t.width / 2;
    const hd = t.depth / 2;
    for (const [dx, dz] of [[-hw, -hd], [hw, -hd], [-hw, hd], [hw, hd]]) {
      b.add('towerSteel', xform(box(0.34, top, 0.34), { x: t.x + dx, y: top / 2, z: t.z + dz }));
    }
    for (let y = 3; y <= top; y += 3) {
      b.add('towerSteel', xform(box(t.width, 0.2, 0.2), { x: t.x, y, z: t.z - hd }));
      b.add('towerSteel', xform(box(t.width, 0.2, 0.2), { x: t.x, y, z: t.z + hd }));
      b.add('towerSteel', xform(box(0.2, 0.2, t.depth), { x: t.x - hw, y, z: t.z }));
      b.add('towerSteel', xform(box(0.2, 0.2, t.depth), { x: t.x + hw, y, z: t.z }));
      const flip = (y / 3) % 2 === 0 ? 1 : -1;
      const lenW = Math.hypot(t.width, 3);
      const lenD = Math.hypot(t.depth, 3);
      for (const dz of [-hd, hd]) {
        b.add('towerSteel', xform(box(0.12, lenW, 0.12), { x: t.x, y: y - 1.5, z: t.z + dz, rz: flip * Math.atan2(t.width, 3) }));
      }
      b.add('towerSteel', xform(box(0.12, lenD, 0.12), { x: t.x - hw, y: y - 1.5, z: t.z, rx: flip * Math.atan2(t.depth, 3) }));
      // grated landing every 4th level
      if ((y / 3) % 4 === 0) b.add('grating', xform(box(t.width - 0.3, 0.08, t.depth - 0.3), { x: t.x, y, z: t.z }));
    }
    // guide rails for the platform (rocket side of the tower)
    for (const dz of [-1.6, 1.6]) {
      b.add('craneYellow', xform(box(0.22, top, 0.3), { x: t.x + hw + 0.2, y: top / 2, z: t.z + dz }));
    }
    // cap + beacon + cable trunk
    b.add('beamDark', xform(box(t.width + 0.6, 0.5, t.depth + 0.6), { x: t.x, y: top + 0.25, z: t.z }));
    b.add('beacon', xform(cyl(0.22, 0.22, 0.4, 12), { x: t.x, y: top + 0.7, z: t.z }));
    b.add('black', xform(cyl(0.18, 0.18, top, 10), { x: t.x - hw + 0.5, y: top / 2, z: t.z - hd + 0.5 }));
    b.add('steel', xform(cyl(0.1, 0.1, top, 8), { x: t.x - hw + 0.5, y: top / 2, z: t.z + hd - 0.5 }));
    this.group.add(b.build(worldMaterial, true));

    // ---- moving platform
    const p = new GeoBatch();
    const w = e.width;
    const d = e.depth;
    p.add('grating', xform(box(w, 0.14, d), { y: DECK - 0.07 }));
    p.add('beamDark', xform(box(w + 0.12, 0.2, d + 0.12), { y: DECK - 0.2 }));
    // hazard edge facing the rocket and the entrance
    p.add('hazard', tileUV(xform(box(0.08, 0.2, d + 0.14), { x: w / 2 + 0.08, y: DECK - 0.12 }), d / 0.6, 0.4));
    p.add('hazard', tileUV(xform(box(w + 0.14, 0.2, 0.08), { z: d / 2 + 0.08, y: DECK - 0.12 }), w / 0.6, 0.4));
    // carriage arms to the tower rails
    for (const dz of [-1.6, 1.6]) p.add('craneYellow', xform(box(0.5, 0.5, 0.5), { x: -w / 2 - 0.05, y: DECK + 0.1, z: dz }));
    const post = (x: number, z: number) => p.add('craneYellow', xform(cyl(0.035, 0.035, 1.1, 8), { x, y: DECK + 0.55, z }));
    const rail = (x0: number, z0: number, x1: number, z1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const ry = Math.atan2(x1 - x0, z1 - z0);
      for (const y of [DECK + 0.55, DECK + 1.08]) {
        p.add('craneYellow', xform(cyl(0.03, 0.03, len, 8), { rx: Math.PI / 2, x: (x0 + x1) / 2, y, z: (z0 + z1) / 2, ry }));
      }
    };
    const hx = w / 2 - 0.08;
    const hz = d / 2 - 0.08;
    // back (-z), rocket side (+x), tower side (-x); front (+z) has a gate gap
    rail(-hx, -hz, hx, -hz);
    rail(hx, -hz, hx, hz);
    rail(-hx, -hz, -hx, hz);
    rail(-hx, hz, -0.9, hz);
    rail(0.9, hz, hx, hz);
    for (const [x, z] of [[-hx, -hz], [0, -hz], [hx, -hz], [hx, 0], [hx, hz], [-hx, hz], [-hx, 0], [-0.9, hz], [0.9, hz]]) post(x, z);
    // control console on the back rail
    p.add('beamDark', xform(box(0.12, 1.0, 0.12), { y: DECK + 0.5, z: -hz + 0.25 }));
    p.add('crateGrey', xform(box(0.9, 0.5, 0.16), { y: DECK + 1.2, z: -hz + 0.27, rx: -0.35 }));
    p.add('led', xform(box(0.8, 0.02, 0.02), { y: DECK + 0.97, z: -hz + 0.4 }));
    this.platform.add(p.build(worldMaterial, true));

    // hologram arrow buttons
    const mkButton = (up: boolean, x: number): Interactable => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), makeHoloScreenMaterial(arrowTexture(up), 1.6, 60));
      mesh.position.set(x, DECK + 1.2, -hz + 0.37);
      mesh.rotation.x = -0.35;
      this.platform.add(mesh);
      const pick = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.44, 0.2), new THREE.MeshBasicMaterial({ visible: false }));
      pick.position.copy(mesh.position);
      this.platform.add(pick);
      return {
        targets: [pick],
        range: CONFIG.player.panelRange,
        label: () => `Lift - hold [E] to go ${up ? 'up' : 'down'}`,
        onHold: () => {
          this.command = up ? 1 : -1;
        },
      };
    };
    this.interactables.push(mkButton(true, -0.2), mkButton(false, 0.2));

    // gate bar that closes while the platform is raised
    const gate = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.8, 8).rotateZ(Math.PI / 2), worldMaterial('hazard'));
    gate.position.set(0, DECK + 1.08, hz);
    this.gate = gate;
    gate.visible = false;
    this.platform.add(gate);

    this.platform.position.set(e.x, 0, e.z);
    this.group.add(this.platform);

    // static colliders: tower body, plus rails while parked
    this.colliders.push(boxAt(t.x, t.z, t.width + 0.4, t.depth + 0.4));
    const cx = e.x;
    const cz = e.z;
    this.colliders.push(
      { minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2 - 0.05, maxZ: cz - d / 2 + 0.1, maxY: 1.4 },
      { minX: cx + w / 2 - 0.1, maxX: cx + w / 2 + 0.05, minZ: cz - d / 2, maxZ: cz + d / 2, maxY: 1.4 },
      { minX: cx - w / 2, maxX: cx - 0.9, minZ: cz + d / 2 - 0.1, maxZ: cz + d / 2 + 0.05, maxY: 1.4 },
      { minX: cx + 0.9, maxX: cx + w / 2, minZ: cz + d / 2 - 0.1, maxZ: cz + d / 2 + 0.05, maxY: 1.4 },
    );
  }

  /** World height of the deck surface. */
  deckY(): number {
    return DECK + this.height;
  }

  inside(x: number, z: number, margin = 0): boolean {
    const e = this.e;
    return (
      x > e.x - e.width / 2 + margin && x < e.x + e.width / 2 - margin &&
      z > e.z - e.depth / 2 + margin && z < e.z + e.depth / 2 - margin
    );
  }

  /** Ground height for a player at (x, z) whose feet are at feetY. */
  groundAt(x: number, z: number, feetY: number): number {
    if (this.inside(x, z) && feetY >= this.deckY() - CONFIG.player.stepHeight) return this.deckY();
    return 0;
  }

  /** While raised, keeps a rider inside the railings. */
  constrain(p: { x: number; z: number }, feetY: number): void {
    if (this.height < 0.05 || Math.abs(feetY - this.deckY()) > 0.5) return;
    const e = this.e;
    const m = CONFIG.player.radius + 0.1;
    p.x = Math.min(e.x + e.width / 2 - m, Math.max(e.x - e.width / 2 + m, p.x));
    p.z = Math.min(e.z + e.depth / 2 - m, Math.max(e.z - e.depth / 2 + m, p.z));
  }

  /** The deck as a moving floor for loose-part physics (railings included). */
  physicsPlatform(): Platform {
    const e = this.e;
    const top = this.deckY();
    return {
      minX: e.x - e.width / 2, maxX: e.x + e.width / 2, minZ: e.z - e.depth / 2, maxZ: e.z + e.depth / 2,
      top, dy: this.lastDy,
      rails: this.colliders.slice(1).map((c) => ({ minX: c.minX, maxX: c.maxX, minZ: c.minZ, maxZ: c.maxZ, minY: top, maxY: top + 1.1 })),
    };
  }

  reset(): void {
    this.lastDy = 0;
    this.height = 0;
    this.velocity = 0;
    this.platform.position.y = 0;
  }

  update(dt: number): void {
    const C = CONFIG.elevator;
    let target = this.command * C.speed;
    // ease out near the ends of travel
    if (target > 0) target = Math.min(target, (C.maxHeight - this.height) * 3 + 0.05);
    if (target < 0) target = Math.max(target, -this.height * 3 - 0.05);
    const dv = target - this.velocity;
    this.velocity += Math.sign(dv) * Math.min(Math.abs(dv), C.accel * dt);
    const before = this.height;
    this.height = Math.min(C.maxHeight, Math.max(0, this.height + this.velocity * dt));
    this.lastDy = this.height - before;
    if (this.height === 0 || this.height === C.maxHeight) {
      if (Math.sign(this.velocity) === (this.height === 0 ? -1 : 1)) this.velocity = 0;
    }
    this.platform.position.y = this.height;
    this.gate.visible = this.height > 0.05;
    audio.setElevator(this.velocity / C.speed);
    this.command = 0;
  }
}
