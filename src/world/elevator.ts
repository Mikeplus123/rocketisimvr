/**
 * Assembly tower with an elevator work platform. The console has an UP and a
 * DOWN hologram button: look at one (its outline glows white) and left-click
 * to start moving; click it again to stop, click the other one to reverse.
 * The platform eases in and out and stops by itself at the top / bottom.
 * A hologram level line shows the deck height against the rocket.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import { GeoBatch, box, cyl, xform } from '../parts/geo';
import { makeHoloMaterial, makeHoloScreenMaterial } from '../parts/hologram';
import { makeCanvas } from '../parts/textures';
import type { Interactable } from '../player/interaction';
import type { Platform } from '../building/loosePhysics';
import { boxAt, type BoxCollider } from './colliders';
import { LiftMotion } from './liftMotion';
import { tileUV, worldMaterial } from './worldMaterials';

const DECK = 0.28; // deck surface height above the floor when parked
const RAIL_H = 1.1; // guardrail height above the deck
const TOE = 0.15; // toe board on the open (rocket) side

type ButtonState = 'idle' | 'hover' | 'active' | 'activeHover';

/** Hologram button face: outline, arrow and label. Black = transparent (additive). */
function buttonTexture(up: boolean, state: ButtonState): THREE.Texture {
  const W = 160;
  const H = 200;
  const [c, ctx] = makeCanvas(W, H);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  const active = state === 'active' || state === 'activeHover';
  const hover = state === 'hover' || state === 'activeHover';
  const main = active ? CONFIG.colors.goodCss : CONFIG.colors.holoCss;
  const outline = hover ? '#ffffff' : main;
  // outline strokes (glow white on hover)
  ctx.lineJoin = 'round';
  if (hover) {
    ctx.shadowColor = '#ffffff';
    ctx.shadowBlur = 14;
  }
  ctx.strokeStyle = outline;
  ctx.lineWidth = hover ? 9 : 6;
  ctx.beginPath();
  ctx.roundRect(10, 10, W - 20, H - 20, 18);
  ctx.stroke();
  ctx.shadowBlur = 0;
  // inner fill when moving
  if (active) {
    ctx.fillStyle = 'rgba(110, 231, 160, 0.22)';
    ctx.beginPath();
    ctx.roundRect(18, 18, W - 36, H - 36, 12);
    ctx.fill();
  }
  // arrow
  ctx.fillStyle = main;
  ctx.strokeStyle = hover ? '#ffffff' : main;
  ctx.lineWidth = 4;
  ctx.beginPath();
  const cx = W / 2;
  if (up) {
    ctx.moveTo(cx, 34);
    ctx.lineTo(cx + 44, 100);
    ctx.lineTo(cx - 44, 100);
  } else {
    ctx.moveTo(cx, 120);
    ctx.lineTo(cx + 44, 54);
    ctx.lineTo(cx - 44, 54);
  }
  ctx.closePath();
  ctx.fill();
  if (hover) ctx.stroke();
  // label
  ctx.fillStyle = hover ? '#ffffff' : main;
  ctx.font = 'bold 34px Segoe UI, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(up ? 'UP' : 'DOWN', cx, up ? 146 : 156);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Tick marks for the height gauge on the tower (one texture repeat = 5 m). */
function gaugeTexture(): THREE.Texture {
  const [c, ctx] = makeCanvas(64, 256);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 64, 256);
  ctx.fillStyle = CONFIG.colors.holoCss;
  ctx.fillRect(56, 0, 4, 256);
  for (let i = 0; i < 5; i++) ctx.fillRect(i === 0 ? 8 : 34, 256 - i * 51.2 - 4, i === 0 ? 52 : 26, 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

interface LiftButton {
  dir: 1 | -1;
  interactable: Interactable;
  material: THREE.ShaderMaterial;
  textures: Record<ButtonState, THREE.Texture>;
  state: ButtonState | null;
}

export class Elevator {
  readonly group = new THREE.Group();
  private platform = new THREE.Group();
  private gate: THREE.Object3D;
  readonly motion = new LiftMotion(CONFIG.elevator.maxHeight, CONFIG.elevator.speed);
  /** Height change during the last update (carries riders and parts). */
  lastDy = 0;
  private buttons: LiftButton[] = [];
  /** Railings etc. in deck-local x/z, height above the deck. */
  private rails: Array<{ minX: number; maxX: number; minZ: number; maxZ: number; h: number; gate: boolean }> = [];
  private levelLine: THREE.Mesh;
  private levelLabel: THREE.Mesh;
  private levelCanvas: [HTMLCanvasElement, CanvasRenderingContext2D];
  private levelTexture: THREE.CanvasTexture;
  private shownLevel = -1;
  private time = 0;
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
    // guardrails: back (-z), tower side (-x) and front (+z, with a gate). The side
    // facing the rocket (+x) stays open for work - only a low toe board there.
    rail(-hx, -hz, hx, -hz);
    rail(-hx, -hz, -hx, hz);
    rail(-hx, hz, -0.9, hz);
    rail(0.9, hz, hx, hz);
    for (const [x, z] of [[-hx, -hz], [0, -hz], [hx, -hz], [hx, hz], [-hx, hz], [-hx, 0], [-0.9, hz], [0.9, hz]]) post(x, z);
    p.add('hazard', tileUV(xform(box(0.06, TOE, d - 0.1), { x: w / 2 - 0.05, y: DECK + TOE / 2 }), d / 0.6, 0.4));
    // control console on the back rail
    p.add('beamDark', xform(box(0.12, 1.0, 0.12), { y: DECK + 0.5, z: -hz + 0.25 }));
    p.add('black', xform(box(0.9, 0.5, 0.16), { y: DECK + 1.2, z: -hz + 0.27, rx: -0.35 }));
    p.add('beamDark', xform(box(0.98, 0.58, 0.12), { y: DECK + 1.2, z: -hz + 0.24, rx: -0.35 }));
    p.add('led', xform(box(0.8, 0.02, 0.02), { y: DECK + 0.97, z: -hz + 0.4 }));
    this.platform.add(p.build(worldMaterial, true));

    // hologram UP / DOWN buttons on the console
    const mkButton = (dir: 1 | -1, x: number): void => {
      const up = dir > 0;
      const textures = {
        idle: buttonTexture(up, 'idle'),
        hover: buttonTexture(up, 'hover'),
        active: buttonTexture(up, 'active'),
        activeHover: buttonTexture(up, 'activeHover'),
      };
      const material = makeHoloScreenMaterial(textures.idle, 1.7, 60);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.4), material);
      mesh.position.set(x, DECK + 1.2, -hz + 0.37);
      mesh.rotation.x = -0.35;
      mesh.renderOrder = 6;
      this.platform.add(mesh);
      const pick = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.46, 0.2), new THREE.MeshBasicMaterial({ visible: false }));
      pick.position.copy(mesh.position);
      pick.rotation.copy(mesh.rotation);
      this.platform.add(pick);
      const interactable: Interactable = {
        targets: [pick],
        range: CONFIG.player.panelRange,
        label: () => this.buttonLabel(dir),
        onClick: () => this.press(dir),
      };
      this.interactables.push(interactable);
      this.buttons.push({ dir, interactable, material, textures, state: null });
    };
    mkButton(1, -0.19);
    mkButton(-1, 0.19);

    // gate bar that closes while the platform is raised
    const gate = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.8, 8).rotateZ(Math.PI / 2), worldMaterial('hazard'));
    gate.position.set(0, DECK + 1.08, hz);
    this.gate = gate;
    gate.visible = false;
    this.platform.add(gate);

    this.platform.position.set(e.x, 0, e.z);
    this.group.add(this.platform);

    // ---- hologram height marker: gauge on the tower, a level line across to
    // the rocket axis at deck height, and a readout
    const gauge = new THREE.Mesh(new THREE.PlaneGeometry(0.32, top), makeHoloScreenMaterial(gaugeTexture(), 1.1, 400));
    const gt = gauge.material as THREE.ShaderMaterial;
    (gt.uniforms.uMap.value as THREE.Texture).repeat.set(1, top / 5);
    gauge.position.set(t.x + hw + 0.06, top / 2 + DECK, t.z + 2.55);
    gauge.rotation.y = Math.PI / 2;
    this.group.add(gauge);
    const m = CONFIG.world.mount;
    const lineStart = e.x + e.width / 2 + 0.05; // from the open edge of the deck
    const lineLen = m.x - lineStart;
    this.levelLine = new THREE.Mesh(
      new THREE.BoxGeometry(lineLen, 0.025, 0.025).translate(lineLen / 2, 0, 0),
      makeHoloMaterial({ intensity: 2.4, opacity: 0.9 }),
    );
    this.levelLine.position.set(lineStart, DECK, m.z);
    this.levelLine.renderOrder = 7;
    this.group.add(this.levelLine);
    this.levelCanvas = makeCanvas(256, 96);
    this.levelTexture = new THREE.CanvasTexture(this.levelCanvas[0]);
    this.levelTexture.colorSpace = THREE.SRGBColorSpace;
    this.levelLabel = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.45), makeHoloScreenMaterial(this.levelTexture, 1.6, 120));
    this.levelLabel.position.set(t.x + hw + 0.08, DECK + 0.45, t.z + 2.55);
    this.levelLabel.rotation.y = Math.PI / 2;
    this.levelLabel.renderOrder = 7;
    this.group.add(this.levelLabel);

    // static collider: the tower body
    this.colliders.push(boxAt(t.x, t.z, t.width + 0.4, t.depth + 0.4));
    // guardrails in platform-local coordinates (x, z relative to the deck centre)
    const r = (minX: number, maxX: number, minZ: number, maxZ: number, h: number, gate = false) =>
      this.rails.push({ minX, maxX, minZ, maxZ, h, gate });
    r(-w / 2, w / 2, -d / 2 - 0.05, -d / 2 + 0.1, RAIL_H); // back
    r(-w / 2 - 0.05, -w / 2 + 0.1, -d / 2, d / 2, RAIL_H); // tower side
    r(-w / 2, -0.9, d / 2 - 0.1, d / 2 + 0.05, RAIL_H); // front left
    r(0.9, w / 2, d / 2 - 0.1, d / 2 + 0.05, RAIL_H); // front right
    r(-0.9, 0.9, d / 2 - 0.1, d / 2 + 0.05, RAIL_H, true); // gate (closed while raised)
    r(w / 2 - 0.1, w / 2 + 0.02, -d / 2, d / 2, TOE); // toe board, open side
    r(-0.5, 0.5, -d / 2 + 0.1, -d / 2 + 0.5, 1.5); // control console
  }

  /** Height the platform has been raised (0 .. max). */
  get height(): number {
    return this.motion.height;
  }

  /** Debug / load: put the platform at a height, stopped. */
  set height(h: number) {
    this.motion.reset(Math.min(CONFIG.elevator.maxHeight, Math.max(0, h)));
    this.platform.position.y = this.motion.height;
  }

  /** Left click on UP (+1) / DOWN (-1). */
  press(dir: 1 | -1): void {
    const before = this.motion.command;
    this.motion.toggle(dir);
    if (this.motion.command === before) {
      audio.error();
      return;
    }
    audio.click();
  }

  private buttonLabel(dir: 1 | -1): string {
    const m = this.motion;
    const word = dir > 0 ? 'up' : 'down';
    if (m.command === dir) return 'Click \u2014 Stop';
    if (dir > 0 && m.height >= CONFIG.elevator.maxHeight - 1e-3) return 'Top reached';
    if (dir < 0 && m.height <= 1e-3) return 'Already at the bottom';
    if (m.command === -dir) return `Click \u2014 Reverse, move ${word}`;
    return `Click \u2014 Move ${word}`;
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

  /** True when someone with feet at feetY stands on the deck (within 5 cm). */
  standsOn(x: number, z: number, feetY: number): boolean {
    return this.inside(x, z) && Math.abs(feetY - this.deckY()) < 0.05;
  }

  /** Is the gate closed (platform off the ground)? */
  get raised(): boolean {
    return this.motion.height > 0.05;
  }

  /** Railings in world space (gate only while raised). */
  railBoxes(): BoxCollider[] {
    const e = this.e;
    return this.rails
      .filter((r) => !r.gate || this.raised)
      .map((r) => ({ minX: e.x + r.minX, maxX: e.x + r.maxX, minZ: e.z + r.minZ, maxZ: e.z + r.maxZ, maxY: this.deckY() + r.h }));
  }

  /**
   * Keeps a rider on the raised deck: blocked by the railings, and kept back from
   * the open rocket-side edge (a safety line - you cannot walk off a raised lift).
   */
  constrain(p: { x: number; z: number }, radius: number): void {
    const e = this.e;
    const m = radius + 0.05;
    p.x = Math.min(e.x + e.width / 2 - m, Math.max(e.x - e.width / 2 + m, p.x));
    p.z = Math.min(e.z + e.depth / 2 - m, Math.max(e.z - e.depth / 2 + m, p.z));
  }

  /** The deck as a moving floor for loose-part physics (railings included). */
  physicsPlatform(): Platform {
    const e = this.e;
    const top = this.deckY();
    const rails = this.railBoxes().map((c) => ({ minX: c.minX, maxX: c.maxX, minZ: c.minZ, maxZ: c.maxZ, minY: top, maxY: c.maxY! }));
    // the deck slab itself: pushes aside parts it comes down onto
    rails.push({ minX: e.x - e.width / 2, maxX: e.x + e.width / 2, minZ: e.z - e.depth / 2, maxZ: e.z + e.depth / 2, minY: top - 0.35, maxY: top });
    return {
      minX: e.x - e.width / 2, maxX: e.x + e.width / 2, minZ: e.z - e.depth / 2, maxZ: e.z + e.depth / 2,
      top, dy: this.lastDy, rails,
    };
  }

  reset(): void {
    this.lastDy = 0;
    this.motion.reset(0);
    this.platform.position.y = 0;
  }

  update(dt: number): void {
    this.time += dt;
    const before = this.motion.height;
    const ev = this.motion.step(dt);
    this.lastDy = this.motion.height - before;
    if (ev === 'stop') audio.liftStop();
    this.platform.position.y = this.motion.height;
    // the buttons are raycast this frame: keep their world matrices current
    if (this.lastDy !== 0) this.platform.updateMatrixWorld(true);
    this.gate.visible = this.motion.height > 0.05;
    audio.setElevator(this.motion.velocity / CONFIG.elevator.speed);

    // buttons: idle blue, white outline on hover, green + gentle pulse while moving
    for (const b of this.buttons) {
      const active = this.motion.command === b.dir;
      const hover = !!b.interactable.hovered;
      const state: ButtonState = active ? (hover ? 'activeHover' : 'active') : hover ? 'hover' : 'idle';
      if (state !== b.state) {
        b.state = state;
        b.material.uniforms.uMap.value = b.textures[state];
      }
      b.material.uniforms.uIntensity.value = active ? 1.6 + 0.45 * Math.sin(this.time * 5.5) : hover ? 2.1 : 1.7;
    }

    // level marker follows the deck
    const deck = this.deckY();
    this.levelLine.position.y = deck + 0.01;
    this.levelLabel.position.y = deck + 0.5;
    const shown = Math.round(this.motion.height * 10) / 10;
    if (shown !== this.shownLevel) {
      this.shownLevel = shown;
      const [, ctx] = this.levelCanvas;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, 256, 96);
      ctx.strokeStyle = CONFIG.colors.holoCss;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(6, 70);
      ctx.lineTo(28, 48);
      ctx.lineTo(6, 26);
      ctx.stroke();
      ctx.fillStyle = CONFIG.colors.holoCss;
      ctx.font = 'bold 46px Segoe UI, Arial, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${shown.toFixed(1)} m`, 42, 50);
      this.levelTexture.needsUpdate = true;
    }
  }
}
