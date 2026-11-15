/**
 * Physical controls, ONE module shared by the lab and the cockpit:
 * Button (poked, 1 cm travel), Switch (flicked), Lever (1-DOF slide or arc), Guard (lift cover),
 * Stick (2-axis tilt + twist, clamped 25 deg). Desktop: click = poke, drag = lever / stick.
 *
 * Local frame of every control: +Z = out of the panel toward the user, +Y = up along the panel.
 * The control only owns logic and moves `moving` (its visible moving part, a child of `root`).
 */
import * as THREE from 'three';
import type { Hand } from '../xr/hands';
import { inputLock } from '../core/inputLock';
import { Aimer, NEAR_GRAB, rayLength, type AimTarget } from './aim';

/** Sound / feedback hooks (set by the game; silent in tests). */
export const controlFx = {
  sound: (_id: 'button_press' | 'switch_click' | 'guard_flip' | 'ui_tick', _strength = 1): void => {},
};

export const BUTTON_TRAVEL = 0.01;
export const STICK_MAX = (25 * Math.PI) / 180;

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e = new THREE.Euler();

export abstract class Control {
  readonly root = new THREE.Group();
  moving: THREE.Object3D | null = null;
  enabled = true;
  /** Hint: this is the next thing to use (the cockpit makes it pulse). */
  hot = false;
  heldBy: Hand | null = null;
  /** Where the hand grabs / aims (local). */
  readonly handle = new THREE.Vector3();
  aimR = 0.025;
  constructor(readonly id: string, public label: string) {
    this.root.name = id;
  }
  /** Can be grabbed and dragged (lever, guard, stick). */
  get draggable(): boolean {
    return false;
  }
  /** Desktop click / remote trigger. */
  abstract poke(hand?: Hand): void;
  /** XR fingertip near the control this frame (local coords). */
  touch(_local: THREE.Vector3, _hand: Hand): void {}
  grabStart(hand: Hand): void {
    this.heldBy = hand;
  }
  grabMove(_local: THREE.Vector3, _hand: Hand): void {}
  /** Desktop drag (mouse deltas, px). */
  drag(_dx: number, _dy: number): void {}
  grabEnd(): void {
    this.heldBy = null;
  }
  tick(_dt: number): void {}
  handleWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.root.localToWorld(out.copy(this.handle));
  }
}

/** Push button: the tip pushes the cap in along -Z; fires at 80 % of the 1 cm travel. */
export class Button extends Control {
  depth = 0;
  private armed = true;
  private touched = false;
  private pulse = 0;
  onPress: (hand?: Hand) => void = () => {};
  /** `half` = half size of the square cap, `top` = height of the cap face above the panel. */
  constructor(id: string, label: string, readonly half = 0.014, readonly top = 0.012) {
    super(id, label);
    this.handle.set(0, 0, top);
    this.aimR = half * 1.3;
  }
  private fire(hand?: Hand): void {
    if (!this.enabled) {
      controlFx.sound('ui_tick', 0.4);
      return;
    }
    controlFx.sound('button_press');
    hand?.thump();
    this.onPress(hand);
  }
  poke(hand?: Hand): void {
    this.pulse = 0.18;
    this.fire(hand);
  }
  override touch(l: THREE.Vector3, hand: Hand): void {
    const m = this.half + 0.006;
    if (Math.abs(l.x) > m || Math.abs(l.y) > m || l.z < -0.03 || l.z > this.top + 0.03) return;
    this.touched = true;
    this.depth = clamp(this.top - l.z, 0, BUTTON_TRAVEL);
    if (this.armed && this.depth >= BUTTON_TRAVEL * 0.8) {
      this.armed = false;
      this.fire(hand);
    }
  }
  override tick(dt: number): void {
    if (this.pulse > 0) {
      this.pulse -= dt;
      this.depth = BUTTON_TRAVEL;
    } else if (!this.touched) this.depth = Math.max(0, this.depth - dt * 0.12);
    if (this.depth <= BUTTON_TRAVEL * 0.3) this.armed = true;
    this.touched = false;
    if (this.moving) this.moving.position.z = -this.depth;
  }
}

/** Toggle switch: flicked up / down by a fingertip moving 8 mm across the bat. */
export class Switch extends Control {
  on = false;
  private entry = new Map<Hand, number>();
  private seen = new Set<Hand>();
  onChange: (on: boolean, hand?: Hand) => void = () => {};
  constructor(id: string, label: string) {
    super(id, label);
    this.handle.set(0, 0, 0.02);
  }
  set(on: boolean, hand?: Hand, silent = false): void {
    if (on === this.on || !this.enabled) return;
    this.on = on;
    if (!silent) {
      controlFx.sound('switch_click');
      hand?.thump();
      this.onChange(on, hand);
    }
  }
  poke(hand?: Hand): void {
    if (!this.enabled) controlFx.sound('ui_tick', 0.4);
    this.set(!this.on, hand);
  }
  override touch(l: THREE.Vector3, hand: Hand): void {
    if (Math.abs(l.x) > 0.02 || Math.abs(l.y) > 0.035 || l.z < -0.01 || l.z > 0.05) return;
    this.seen.add(hand);
    const y0 = this.entry.get(hand);
    if (y0 === undefined) {
      this.entry.set(hand, l.y);
      return;
    }
    if (l.y - y0 > 0.008) {
      this.set(true, hand);
      this.entry.set(hand, l.y);
    } else if (l.y - y0 < -0.008) {
      this.set(false, hand);
      this.entry.set(hand, l.y);
    }
  }
  override tick(dt: number): void {
    for (const h of this.entry.keys()) if (!this.seen.has(h)) this.entry.delete(h);
    this.seen.clear();
    if (this.moving) {
      const want = this.on ? -0.45 : 0.45;
      this.moving.rotation.x += (want - this.moving.rotation.x) * Math.min(1, dt * 30);
    }
  }
}

export interface LeverOpts {
  /** 'slide' along local Y between a and b (m); 'arc' about local X between angles a and b (rad from +Y toward +Z). */
  mode: 'slide' | 'arc';
  a: number;
  b: number;
  /** Arc: handle distance from the pivot (m). */
  length?: number;
  /** Values 0..1 the lever clicks into on release. */
  detents?: number[];
  /** Returns to this value when let go. */
  springTo?: number;
  value?: number;
}

/** Lever: the grabbing hand is projected onto the lever's one degree of freedom. */
export class Lever extends Control {
  value: number;
  onChange: (v: number, hand?: Hand) => void = () => {};
  private lastDetent = -1;
  constructor(id: string, label: string, readonly o: LeverOpts) {
    super(id, label);
    this.value = o.value ?? 0;
    this.aimR = 0.03;
    this.refresh();
  }
  override get draggable(): boolean {
    return true;
  }
  /** Lever coordinate (m or rad) for a value. */
  coord(v = this.value): number {
    return this.o.a + (this.o.b - this.o.a) * v;
  }
  /** Projection of a local point onto the DOF -> value 0..1. */
  project(l: THREE.Vector3): number {
    const c = this.o.mode === 'slide' ? l.y : Math.atan2(l.z, l.y);
    return clamp((c - this.o.a) / (this.o.b - this.o.a), 0, 1);
  }
  /** Put the handle and the moving part where `value` says. */
  refresh(): void {
    const c = this.coord();
    if (this.o.mode === 'slide') this.handle.set(0, c, 0.03);
    else this.handle.set(0, Math.cos(c) * (this.o.length ?? 0.08), Math.sin(c) * (this.o.length ?? 0.08));
    if (this.moving) {
      if (this.o.mode === 'slide') this.moving.position.y = c;
      else this.moving.rotation.x = c;
    }
  }
  setValue(v: number, hand?: Hand, silent = false): void {
    v = clamp(v, 0, 1);
    if (v === this.value) return;
    this.value = v;
    const d = this.o.detents;
    if (d) {
      let near = 0;
      for (let i = 1; i < d.length; i++) if (Math.abs(d[i] - v) < Math.abs(d[near] - v)) near = i;
      if (near !== this.lastDetent) {
        this.lastDetent = near;
        if (!silent) {
          controlFx.sound('ui_tick');
          hand?.tick();
        }
      }
    }
    this.refresh();
    if (!silent) this.onChange(v, hand);
  }
  poke(): void {}
  override grabMove(l: THREE.Vector3, hand: Hand): void {
    if (this.enabled) this.setValue(this.project(l), hand);
  }
  override drag(_dx: number, dy: number): void {
    if (this.enabled) this.setValue(this.value - dy * 0.004 * Math.sign(this.o.b - this.o.a || 1) * (this.o.mode === 'arc' ? -1 : 1));
  }
  override grabEnd(): void {
    const hand = this.heldBy ?? undefined;
    super.grabEnd();
    const d = this.o.detents;
    if (d) {
      let near = d[0];
      for (const x of d) if (Math.abs(x - this.value) < Math.abs(near - this.value)) near = x;
      this.setValue(near, hand);
    }
  }
  override tick(dt: number): void {
    if (this.o.springTo !== undefined && !this.heldBy && this.value !== this.o.springTo) {
      const s = this.o.springTo;
      const v = this.value + clamp(s - this.value, -dt * 4, dt * 4);
      this.setValue(Math.abs(v - s) < 1e-3 ? s : v);
    }
  }
}

/** Guard: a hinged cover (arc lever) that stays open or shut; the control under it works only when open. */
export class Guard extends Lever {
  onOpen: (open: boolean) => void = () => {};
  private was = false;
  constructor(id: string, label: string, length = 0.05) {
    // closed = lying flat over the button below the hinge; open = flipped up
    super(id, label, { mode: 'arc', a: Math.PI * 0.95, b: 0.15, length });
    this.aimR = 0.035;
  }
  get open(): boolean {
    return this.value > 0.6;
  }
  private settle(v: number, hand?: Hand): void {
    this.setValue(v, hand);
    if (this.open !== this.was) {
      this.was = this.open;
      controlFx.sound('guard_flip');
      hand?.thump();
      this.onOpen(this.open);
    }
  }
  override poke(hand?: Hand): void {
    this.settle(this.open ? 0 : 1, hand);
  }
  override drag(_dx: number, dy: number): void {
    this.setValue(this.value - dy * 0.006);
  }
  override grabEnd(): void {
    const hand = this.heldBy ?? undefined;
    this.heldBy = null;
    this.settle(this.value > 0.5 ? 1 : 0, hand);
  }
}

/** Stick: tilt (pitch / roll) and twist (yaw) follow the hand's rotation since the grab, clamped to 25 deg. */
export class Stick extends Control {
  /** Normalised -1..1. pitch = tilt about X (forward = +), roll = tilt about Z (right = +), yaw = twist. */
  pitch = 0;
  roll = 0;
  yaw = 0;
  private q0 = new THREE.Quaternion();
  constructor(id: string, label: string, readonly gripH = 0.1) {
    super(id, label);
    this.handle.set(0, gripH, 0);
    this.aimR = 0.04;
  }
  override get draggable(): boolean {
    return true;
  }
  poke(): void {}
  /** Hand orientation in the stick's frame. */
  private localQuat(hand: Hand, out: THREE.Quaternion): THREE.Quaternion {
    this.root.getWorldQuaternion(_q2);
    return out.copy(_q2.invert()).multiply(hand.quat);
  }
  override grabStart(hand: Hand): void {
    super.grabStart(hand);
    this.localQuat(hand, this.q0).invert();
  }
  /** Set from a rotation (stick frame) relative to the grab pose. */
  setFromRotation(rel: THREE.Quaternion): void {
    _e.setFromQuaternion(rel, 'YXZ');
    this.pitch = clamp(-_e.x / STICK_MAX, -1, 1);
    this.roll = clamp(-_e.z / STICK_MAX, -1, 1);
    this.yaw = clamp(-_e.y / STICK_MAX, -1, 1);
  }
  override grabMove(_l: THREE.Vector3, hand: Hand): void {
    if (!this.enabled) return;
    this.setFromRotation(this.localQuat(hand, _q).multiply(this.q0));
  }
  override drag(dx: number, dy: number): void {
    if (!this.enabled) return;
    this.roll = clamp(this.roll + dx * 0.006, -1, 1);
    this.pitch = clamp(this.pitch - dy * 0.006, -1, 1);
  }
  override tick(dt: number): void {
    if (!this.heldBy) {
      const k = Math.exp(-dt * 10);
      this.pitch *= k;
      this.roll *= k;
      this.yaw *= k;
      if (Math.abs(this.pitch) + Math.abs(this.roll) + Math.abs(this.yaw) < 1e-3) this.pitch = this.roll = this.yaw = 0;
    }
    if (this.moving) this.moving.rotation.set(-this.pitch * STICK_MAX, -this.yaw * STICK_MAX, -this.roll * STICK_MAX, 'YXZ');
  }
}

/** Edge detector for poking plain spheres (lab pedestal buttons): true once when the tip enters. */
export class PokeLatch {
  private inside = new Set<string>();
  test(key: string, dist: number, r: number): boolean {
    if (dist < r) {
      if (this.inside.has(key)) return false;
      this.inside.add(key);
      return true;
    }
    if (dist > r + 0.02) this.inside.delete(key);
    return false;
  }
}

/** Runs a group of controls against the hands (VR touch / grab / aim, desktop click / drag). */
export class ControlSet {
  readonly controls: Control[] = [];
  private aimers = new Map<Hand, Aimer>();
  private held = new Map<Hand, Control>();
  private targets: AimTarget[] = [];
  /** What each hand aims at (for highlights). */
  readonly hover = new Map<Hand, Control | null>();

  add<T extends Control>(c: T): T {
    this.controls.push(c);
    return c;
  }
  get(id: string): Control | undefined {
    return this.controls.find((c) => c.id === id);
  }
  releaseAll(): void {
    for (const [hand, c] of this.held) {
      c.grabEnd();
      hand.holding = false;
      hand.captureLook = false;
    }
    this.held.clear();
  }

  update(dt: number, hands: Hand[], active = true): void {
    const live = active && !inputLock.locked;
    if (!live) this.releaseAll();
    else {
      this.targets.length = 0;
      for (const c of this.controls) {
        if (!c.root.visible) continue;
        c.handleWorld(_v);
        this.targets.push({ id: c.id, pos: [_v.x, _v.y, _v.z], r: c.aimR });
      }
      for (const hand of hands) if (hand.connected) this.updateHand(hand);
    }
    for (const c of this.controls) c.tick(dt);
  }

  private updateHand(hand: Hand): void {
    const held = this.held.get(hand);
    if (held) {
      if (hand.xr) held.grabMove(held.root.worldToLocal(_v.copy(hand.pos)), hand);
      else held.drag(hand.dragX, hand.dragY);
      if (hand.xr ? hand.grabUp : !hand.press) {
        held.grabEnd();
        this.held.delete(hand);
        hand.holding = false;
        hand.captureLook = false;
      }
      hand.label = held.label;
      return;
    }
    if (hand.holding) return; // busy with something else (a part)
    let aimer = this.aimers.get(hand);
    if (!aimer) this.aimers.set(hand, (aimer = new Aimer()));
    if (hand.xr) {
      // fingertip pokes and flicks
      for (const c of this.controls) {
        if (c.draggable || !c.root.visible) continue;
        c.root.worldToLocal(_v.copy(hand.origin));
        if (_v.lengthSq() < 0.01) c.touch(_v, hand);
      }
      // near grab: nearest handle within 10 cm
      let near: Control | null = null;
      let best = NEAR_GRAB;
      for (const c of this.controls) {
        if (!c.draggable || !c.root.visible) continue;
        const d = c.handleWorld(_v).distanceTo(hand.pos) - c.aimR;
        if (d < best) {
          best = d;
          near = c;
        }
      }
      if (near) {
        hand.label = near.label;
        if (hand.grabDown && near.enabled) this.grab(hand, near);
        this.hover.set(hand, near);
        return;
      }
    }
    const hit = aimer.pick([hand.origin.x, hand.origin.y, hand.origin.z], [hand.dir.x, hand.dir.y, hand.dir.z], this.targets, hand.xr ? 1.2 : 1.5);
    const c = hit ? this.get(hit.id) ?? null : null;
    this.hover.set(hand, c);
    if (!c || !hit) return;
    if (hit.changed) hand.pulse(0.15, 10);
    hand.label = c.label;
    if (hand.xr) hand.laser = rayLength(hit.t);
    if (c.draggable) {
      if ((hand.xr ? hand.grabDown : hand.pressDown) && c.enabled) {
        // a guard also flips on a plain click
        if (!hand.xr && c instanceof Guard) c.poke(hand);
        else this.grab(hand, c);
      }
    } else if (hand.pressDown) c.poke(hand);
  }

  private grab(hand: Hand, c: Control): void {
    if (c.heldBy) return;
    c.grabStart(hand);
    this.held.set(hand, c);
    hand.holding = true;
    hand.captureLook = !hand.xr;
    hand.tick();
  }
}
