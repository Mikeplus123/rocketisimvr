/**
 * The inside of the player's own crew modules, generated from the rocket tree:
 * one room per stacked crew module, laid out front (capsule) to back along +z and
 * joined by hatches. Used for the walk-through preview, the orbit / zero-g scene and
 * (seat positions) the cockpit. White curved panels, LED strips, padded seats,
 * handrails, lockers. Whole interior = 3 draw calls + 3 per crew figure.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Surface } from '../core/storyAudio';
import { computeLayout } from '../building/layout';
import type { RocketTree } from '../building/rocketTree';
import { getDef } from '../parts/catalog';
import type { CrewStats, PartDef } from '../parts/types';
import type { WalkWorld } from '../player/controller';
import { resolveBox, type BoxCollider } from '../world/colliders';
import { addSeat, addSuit, makeAstronaut, type Figure } from './figure';
import { glowMaterial, litMaterial, VBatch } from './vbatch';

/** Height of the module axis above the floor. */
const AX = 1.05;
const WHITE = 0xf3f4f6;
const GREY = 0xc7ccd3;
const DARK = 0x39414b;
const FLOOR = 0x8f9aa6;
const BLUE = 0x2a6fdb;
const LED = 0xeaf4ff;
const LEN: Record<CrewStats['interior'], number> = { capsule: 2.3, deck: 2.4, habitat: 3.0, cupola: 1.9, airlock: 2.2, lab: 2.4 };

export interface Room {
  def: PartDef;
  kind: CrewStats['interior'];
  z0: number;
  z1: number;
  r: number;
  /** Floor half width. */
  hw: number;
}

export interface SeatSpot {
  /** Floor point under the seat (the sitter faces -z). */
  pos: THREE.Vector3;
  room: number;
}

export interface Rail {
  a: THREE.Vector3;
  b: THREE.Vector3;
}

/** Crew modules of a rocket, from the nose down. */
export function crewModules(tree: RocketTree): PartDef[] {
  const layout = computeLayout(tree, getDef);
  return Object.values(tree.nodes)
    .filter((n) => getDef(n.defId).crew)
    .sort((a, b) => (layout[b.uid]?.y ?? 0) - (layout[a.uid]?.y ?? 0))
    .map((n) => getDef(n.defId));
}

export class Interior implements WalkWorld {
  readonly scene = new THREE.Scene();
  readonly rooms: Room[] = [];
  readonly seats: SeatSpot[] = [];
  readonly rails: Rail[] = [];
  readonly figures: Figure[] = [];
  readonly length: number;
  /** Under the cupola dome: where to float to look out, and the glass centre. */
  cupola: { eye: THREE.Vector3; glass: THREE.Vector3 } | null = null;
  airlock: { suit: THREE.Vector3; lever: THREE.Vector3; hatch: THREE.Vector3 } | null = null;
  private boxes: BoxCollider[] = [];

  /** @param playerSeat seat index left empty for the player (-1 = crew in every seat) */
  constructor(tree: RocketTree, environment: THREE.Texture | null, playerSeat = 0) {
    const s = this.scene;
    s.background = new THREE.Color(0x05070b);
    s.environment = environment;
    s.environmentIntensity = 0.35;
    const lit = new VBatch();
    const glow = new VBatch();
    const glass = new VBatch();
    let z = 0;
    for (const def of crewModules(tree)) {
      const kind = def.crew!.interior;
      const r = Math.min(def.radius, 1.7);
      const len = LEN[kind] + (def.crew!.seats === 4 ? 1.0 : 0);
      this.rooms.push({ def, kind, z0: z, z1: z + len, r, hw: Math.sqrt(r * r - AX * AX) });
      z += len;
    }
    this.length = z;
    this.rooms.forEach((room, i) => this.buildRoom(room, i, lit, glow, glass));

    s.add(lit.mesh(litMaterial()), glow.mesh(glowMaterial()));
    if (!glass.empty) {
      const gm = glass.mesh(new THREE.MeshStandardMaterial({ color: 0x9fd0ff, transparent: true, opacity: 0.12, roughness: 0.05, depthWrite: false, side: THREE.DoubleSide }));
      gm.renderOrder = 3;
      s.add(gm);
    }
    // ---- lights: 3, fixed
    s.add(new THREE.HemisphereLight(0xf4f8ff, 0x9aa3ad, 1.25));
    for (const k of [0.25, 0.75]) {
      const p = new THREE.PointLight(0xfff4e6, 5, 7, 2);
      p.position.set(0, AX + 0.7, Math.max(1, this.length) * k);
      s.add(p);
    }
    // ---- crew
    this.seats.forEach((seat, i) => {
      if (i === playerSeat) return;
      const f = makeAstronaut(i);
      f.group.position.copy(seat.pos);
      s.add(f.group);
      this.figures.push(f);
    });
  }

  private buildRoom(room: Room, index: number, lit: VBatch, glow: VBatch, glass: VBatch): void {
    const { r, hw, kind } = room;
    const len = room.z1 - room.z0;
    const last = index === this.rooms.length - 1;
    for (const b of [lit, glow, glass]) b.push(0, 0, room.z0);
    const zc = len / 2;

    // ---- shell: curved white panels with grey seams (the cupola leaves a slot in the roof)
    const shell = (z0: number, z1: number, gap = 0) => {
      const g = new THREE.CylinderGeometry(r, r, z1 - z0, 22, 1, true, gap, Math.PI * 2 - gap * 2);
      lit.add(g, WHITE, 0, AX, (z0 + z1) / 2, Math.PI / 2, gap ? Math.PI : 0, 0);
    };
    if (kind === 'cupola') {
      shell(0, 0.35);
      shell(0.35, len - 0.35, 0.52);
      shell(len - 0.35, len);
    } else shell(0, len);
    for (let zz = 0.02; zz < len; zz += 0.76) lit.add(new THREE.TorusGeometry(r - 0.012, 0.014, 4, 22), GREY, 0, AX, zz);
    lit.box(hw * 2, 0.05, len, FLOOR, 0, -0.025, zc);
    for (const sx of [-1, 1]) {
      lit.box(0.06, 0.3, len, GREY, sx * (hw + 0.02), 0.15, zc);
      // LED strips high on both sides, handrail at hand height
      glow.box(0.05, 0.03, len - 0.3, LED, sx * r * 0.62, AX + r * 0.76, zc);
      const ry = 1.25;
      const rx = sx * (Math.sqrt(Math.max(0.01, r * r - (ry - AX) ** 2)) - 0.09);
      if (kind !== 'habitat' && kind !== 'lab' && kind !== 'airlock') {
        lit.pill(0.02, len - 0.9, BLUE, rx, ry, zc, Math.PI / 2);
        this.rails.push({ a: new THREE.Vector3(rx, ry, room.z0 + 0.4), b: new THREE.Vector3(rx, ry, room.z1 - 0.4) });
      }
    }
    // ceiling rail down the middle (pull yourself along in zero-g)
    if (kind !== 'cupola') {
      lit.pill(0.018, len - 0.7, 0xe0a100, 0, AX + r - 0.1, zc, Math.PI / 2);
      this.rails.push({ a: new THREE.Vector3(0, AX + r - 0.1, room.z0 + 0.35), b: new THREE.Vector3(0, AX + r - 0.1, room.z1 - 0.35) });
    }

    // ---- ends: bulkhead with a hatch opening to the next room, solid wall at the very back
    const wall = (zz: number, door: boolean) => {
      if (!door) {
        lit.add(new THREE.CircleGeometry(r, 22), GREY, 0, AX, zz);
        return;
      }
      const side = r - 0.46;
      lit.box(side, r * 2, 0.08, GREY, -(0.46 + side / 2), AX, zz);
      lit.box(side, r * 2, 0.08, GREY, 0.46 + side / 2, AX, zz);
      lit.box(0.92, AX + r - 1.95, 0.08, GREY, 0, 1.95 + (AX + r - 1.95) / 2, zz);
      // padded hatch rim
      lit.box(0.06, 1.95, 0.14, DARK, -0.46, 0.975, zz);
      lit.box(0.06, 1.95, 0.14, DARK, 0.46, 0.975, zz);
      lit.box(0.98, 0.06, 0.14, DARK, 0, 1.95, zz);
    };
    wall(len, !last);
    if (index === 0) {
      // nose: window frame ring + glass, the sky / Earth is straight ahead
      lit.add(new THREE.RingGeometry(r * 0.62, r, 22), GREY, 0, AX, 0.01);
      lit.add(new THREE.TorusGeometry(r * 0.62, 0.03, 6, 22), DARK, 0, AX, 0.02);
      glass.add(new THREE.CircleGeometry(r * 0.62, 22), 0xffffff, 0, AX, 0.015);
    }

    const seat = (x: number, zz: number) => {
      lit.push(x, 0, zz);
      addSeat(lit);
      lit.pop();
      this.seats.push({ pos: new THREE.Vector3(x, 0, room.z0 + zz), room: index });
      this.box(x, room.z0 + zz + 0.05, 0.56, 0.6);
    };
    const locker = (x: number, zz: number, w: number, h: number, ry: number) => {
      lit.push(x, 0, zz, ry);
      glow.push(x, 0, zz, ry);
      lit.box(w, h, 0.34, WHITE, 0, h / 2 + 0.02, 0);
      for (let i = 0; i < Math.round(w / 0.45); i++) {
        const lx = -w / 2 + 0.225 + i * 0.45;
        lit.box(0.41, h - 0.1, 0.02, GREY, lx, h / 2 + 0.02, -0.175);
        lit.box(0.03, 0.14, 0.03, DARK, lx + 0.14, h / 2, -0.19);
        glow.box(0.12, 0.03, 0.01, [0x4fc3f7, 0xffb74d, 0x81c784][i % 3], lx - 0.08, h - 0.12, -0.19);
      }
      lit.pop();
      glow.pop();
    };

    switch (kind) {
      case 'capsule':
      case 'deck': {
        const n = room.def.crew!.seats;
        // dashboard under the window (the flight cockpit replaces this with real controls)
        lit.box(hw * 1.8, 0.42, 0.3, DARK, 0, 0.72, 0.42, -0.5);
        for (let i = -1; i <= 1; i++) glow.box(hw * 0.5, 0.24, 0.02, i ? 0x1c5d85 : 0x1f8a70, i * hw * 0.58, 0.78, 0.56, -0.5);
        this.box(0, room.z0 + 0.4, hw * 1.8, 0.5);
        if (n === 1) seat(0, 1.35);
        else if (n === 2) {
          seat(-0.34, 1.35);
          seat(0.34, 1.35);
        } else {
          for (const zz of [1.3, 2.4]) for (const x of [-0.5, 0.5]) seat(x, zz);
        }
        if (kind === 'deck') {
          // side windows
          for (const sx of [-1, 1]) glass.box(0.02, 0.5, 0.9, 0xffffff, sx * (r - 0.04) * 0.93, AX + 0.45, 0.9);
        }
        break;
      }
      case 'habitat': {
        // two bunks on the left, lockers on the right, a small table
        for (const y of [0.35, 1.25]) {
          lit.box(0.62, 0.06, 1.9, WHITE, -hw + 0.33, y, zc);
          lit.box(0.56, 0.1, 1.8, 0x5b7fb5, -hw + 0.33, y + 0.08, zc);
          lit.box(0.4, 0.09, 0.3, WHITE, -hw + 0.33, y + 0.17, zc - 0.7);
          lit.box(0.04, 0.3, 1.9, GREY, -hw + 0.64, y + 0.12, zc);
        }
        this.box(-hw + 0.33, room.z0 + zc, 0.66, 1.95);
        locker(hw - 0.19, zc, 1.8, 1.7, -Math.PI / 2);
        this.box(hw - 0.19, room.z0 + zc, 0.4, 1.85);
        this.rails.push({ a: new THREE.Vector3(-hw + 0.66, 1.4, room.z0 + 0.6), b: new THREE.Vector3(-hw + 0.66, 1.4, room.z1 - 0.6) });
        break;
      }
      case 'cupola': {
        // dome in the roof: collar, ring plate, glass on top with six frame bars
        const top = AX + r * 0.86;
        lit.add(new THREE.RingGeometry(0.58, 0.95, 20), GREY, 0, top, zc, Math.PI / 2);
        lit.add(new THREE.CylinderGeometry(0.58, 0.58, 0.55, 20, 1, true), WHITE, 0, top + 0.27, zc);
        lit.add(new THREE.TorusGeometry(0.58, 0.035, 6, 20), DARK, 0, top + 0.55, zc, Math.PI / 2);
        glass.add(new THREE.CircleGeometry(0.58, 20), 0xffffff, 0, top + 0.55, zc, Math.PI / 2);
        for (let i = 0; i < 3; i++) lit.box(1.16, 0.03, 0.03, DARK, 0, top + 0.55, zc, 0, (i / 3) * Math.PI);
        // rungs up to it
        for (const y of [0.5, 1.0, 1.5]) lit.pill(0.02, 0.4, 0xe0a100, hw + 0.02, y, zc, 0, 0, 0);
        this.cupola = { eye: new THREE.Vector3(0, top + 0.2, room.z0 + zc), glass: new THREE.Vector3(0, top + 0.55, room.z0 + zc) };
        this.rails.push({ a: new THREE.Vector3(-0.5, top + 0.05, room.z0 + zc), b: new THREE.Vector3(0.5, top + 0.05, room.z0 + zc) });
        break;
      }
      case 'airlock': {
        // suit rack on the left, the outer hatch with its lever on the right
        lit.box(0.08, 1.9, 1.5, GREY, -hw + 0.06, 0.95, zc);
        for (const dz of [-0.4, 0.4]) {
          lit.push(-hw + 0.3, 0, zc + dz, Math.PI / 2);
          addSuit(lit);
          lit.pop();
        }
        this.box(-hw + 0.28, room.z0 + zc, 0.5, 1.5);
        const hx = Math.sqrt(r * r - 0.01) - 0.06;
        lit.add(new THREE.TorusGeometry(0.52, 0.05, 6, 22), 0xe0a100, hx - 0.02, AX, zc, 0, Math.PI / 2);
        lit.add(new THREE.CircleGeometry(0.5, 22), DARK, hx - 0.03, AX, zc, 0, -Math.PI / 2);
        lit.box(0.05, 0.06, 0.5, 0xc9ced4, hx - 0.1, AX, zc);
        lit.box(0.06, 0.34, 0.06, 0xd9342b, hx - 0.12, AX - 0.1, zc + 0.75);
        glow.box(0.02, 0.08, 0.3, 0xff5040, hx - 0.06, AX + 0.62, zc);
        this.airlock = {
          suit: new THREE.Vector3(-hw + 0.3, 1.2, room.z0 + zc - 0.4),
          lever: new THREE.Vector3(hx - 0.12, AX - 0.1, room.z0 + zc + 0.75),
          hatch: new THREE.Vector3(hx, AX, room.z0 + zc),
        };
        break;
      }
      case 'lab': {
        // workbench with a glovebox, microscope and a plant; drawer rack opposite
        lit.box(0.5, 0.06, 1.9, WHITE, hw - 0.27, 0.9, zc);
        lit.box(0.46, 0.86, 1.86, GREY, hw - 0.27, 0.44, zc);
        lit.box(0.4, 0.44, 0.7, WHITE, hw - 0.26, 1.16, zc - 0.5);
        glow.box(0.02, 0.3, 0.56, 0x9fe4ff, hw - 0.47, 1.16, zc - 0.5);
        lit.cyl(0.04, 0.26, DARK, hw - 0.25, 1.06, zc + 0.2);
        lit.box(0.14, 0.03, 0.14, DARK, hw - 0.25, 0.94, zc + 0.2);
        lit.cyl(0.07, 0.12, 0xb86b3c, hw - 0.25, 0.99, zc + 0.65);
        for (const [dx, dy, dz] of [[0, 0.16, 0], [0.05, 0.22, 0.04], [-0.05, 0.2, -0.04], [0.02, 0.28, -0.02]]) lit.sph(0.06, 0x3fa34d, hw - 0.25 + dx, 0.99 + dy, zc + 0.65 + dz);
        this.box(hw - 0.27, room.z0 + zc, 0.52, 1.95);
        locker(-hw + 0.19, zc, 1.8, 1.7, Math.PI / 2);
        this.box(-hw + 0.19, room.z0 + zc, 0.4, 1.85);
        break;
      }
    }
    for (const b of [lit, glow, glass]) b.pop();
  }

  private box(x: number, z: number, w: number, d: number): void {
    this.boxes.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });
  }

  roomAt(z: number): Room {
    return this.rooms.find((r) => z < r.z1) ?? this.rooms[this.rooms.length - 1];
  }

  update(time: number): void {
    for (const f of this.figures) f.update(time);
  }

  dispose(): void {
    this.scene.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
  }

  /** Eye position of a seat (world). */
  seatEye(i: number, out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.seats[i].pos).add(new THREE.Vector3(0, 1.12, 0.1));
  }

  // ---------------------------------------------------------------- WalkWorld
  groundAt(): number {
    return 0;
  }

  constrain(p: { x: number; z: number }): void {
    const rad = CONFIG.player.radius;
    for (let pass = 0; pass < 2; pass++) for (const b of this.boxes) resolveBox(p, rad, b);
    p.z = Math.max(0.4, Math.min(this.length - 0.35, p.z));
    const room = this.roomAt(p.z);
    let lim = room.hw - rad;
    for (const r of this.rooms) if (r !== this.rooms[this.rooms.length - 1] && Math.abs(p.z - r.z1) < 0.34) lim = 0.46 - rad;
    p.x = Math.max(-lim, Math.min(lim, p.x));
  }

  rideDy(): number {
    return 0;
  }

  onPlatform(): boolean {
    return false;
  }

  surfaceAt(): Surface {
    return 'concrete';
  }
}
