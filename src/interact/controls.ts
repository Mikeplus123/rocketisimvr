/**
 * Physical controls, ONE module shared by the lab and the cockpit:
 * Button (poked, 1 cm travel), Switch (flicked), Lever (1-DOF slide or arc), Guard (lift cover),
 * Stick (2-axis tilt + twist). Desktop: click = trigger, drag = lever / stick.
 *
 * VR, made easy to hit and hard to trigger by accident:
 * - every control has an invisible hit zone (`hitR`, sphere round `zoneWorld`); zones never overlap
 *   (see zones.ts). The ray aims at the same zones.
 * - two input channels that cannot conflict: switches / guards / buttons take TOUCH (controller tip)
 *   or TRIGGER; levers / stick take GRIP. A guard is both (trigger lifts it, grip drags it).
 * - one control at a time per hand: the first touch zone the tip enters is locked as the target
 *   until the tip leaves it. The ray picks the single closest zone and shows the highlight a frame
 *   before a trigger press can act on it.
 *
 * Local frame of every control: +Z = out of the panel toward the user, +Y = up along the panel.
 * The control only owns logic and moves `moving` (its visible moving part, a child of `root`).
 */
import * as THREE from 'three';
import type { Hand } from '../xr/hands';
import { inputLock } from '../core/inputLock';
import { Aimer, NEAR_GRAB, rayLength, type AimTarget } from './aim';
import { MIN_HIT_R } from './zones';

/** Sound / feedback hooks (set by the game; silent in tests). */
export const controlFx = {
  sound: (_id: 'button_press' | 'switch_click' | 'guard_flip' | 'ui_tick', _strength = 1): void => {},
};

export const BUTTON_TRAVEL = 0.01;
/** Visual tilt of the stick at full deflection. */
export const STICK_MAX = (25 * Math.PI) / 180;
/** Stick input: full deflection at 15 deg wrist tilt or 6 cm hand offset (the larger wins), 2 deg deadzone. */
export const STICK_FULL_TILT = (15 * Math.PI) / 180;
export const STICK_FULL_OFFSET = 0.06;
export const STICK_DEAD = (2 * Math.PI) / 180;
/** Input smoothing time constant (s). */
export const STICK_SMOOTH = 0.06;
/** A touch-flick needs this much tip travel in the switch's flip direction (m). */
export const FLICK = 0.015;
/** After a flick / trigger the hand waits this long before it can act again (s). */
export const HAND_COOLDOWN = 0.3;
/** The tip must leave a locked zone by this much more before it is let go (m). */
const LOCK_HYST = 0.005;

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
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
  /** Hit-zone radius (m); 0 = default from aimR. */
  hitR = 0;
  /** Hidden from targeting: the control that stands in for it (a button under its guard). */
  coveredBy: Control | null = null;
  /** Shown while a hand or ray is on this control (optional). */
  hoverMesh: THREE.Object3D | null = null;
  /** A hand or ray is on it this frame. */
  hovered = false;
  constructor(readonly id: string, public label: string) {
    this.root.name = id;
  }
  /** Can be grabbed and dragged with grip (lever, guard, stick). */
  get draggable(): boolean {
    return false;
  }
  /** Taken by touch / trigger (switch, button, guard). */
  get touchable(): boolean {
    return !this.draggable;
  }
  /** Hit-zone radius in use. */
  get zoneR(): number {
    return this.hitR > 0 ? this.hitR : this.draggable ? this.aimR + NEAR_GRAB : Math.max(MIN_HIT_R, this.aimR);
  }
  /** Hit-zone centre (world). */
  zoneWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.handleWorld(out);
  }
  /** Desktop click / keyboard. */
  abstract poke(hand?: Hand): void;
  /** Trigger pressed while this is the hand's target (touch or ray). */
  trigger(hand?: Hand): void {
    this.poke(hand);
  }
  /** XR tip inside the zone this frame (local coords). @returns true when it acted (starts the hand cooldown) */
  touch(_local: THREE.Vector3, _hand: Hand): boolean {
    return false;
  }
  /** Same as `touch`, from a world point. */
  touchAt(world: THREE.Vector3, hand: Hand): boolean {
    return this.touch(this.root.worldToLocal(_w.copy(world)), hand);
  }
  /** The hand's tip left the zone (or the lock moved on). */
  leave(_hand: Hand): void {}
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
  private fire(hand?: Hand): boolean {
    if (!this.enabled) {
      controlFx.sound('ui_tick', 0.4);
      return false;
    }
    controlFx.sound('button_press');
    hand?.thump();
    this.onPress(hand);
    return true;
  }
  poke(hand?: Hand): void {
    this.pulse = 0.18;
    this.fire(hand);
  }
  override touch(l: THREE.Vector3, hand: Hand): boolean {
    const m = this.half + 0.006;
    if (Math.abs(l.x) > m || Math.abs(l.y) > m || l.z < -0.03 || l.z > this.top + 0.03) return false;
    this.touched = true;
    this.depth = clamp(this.top - l.z, 0, BUTTON_TRAVEL);
    if (this.armed && this.depth >= BUTTON_TRAVEL * 0.8) {
      this.armed = false;
      return this.fire(hand);
    }
    return false;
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

/**
 * Toggle switch (+Y = ON). Flips by trigger (touching or aiming), or by a touch-flick: the tip
 * moves 1.5 cm up (the flip direction) inside the zone. A flick only ever turns it ON, so brushing
 * past cannot undo progress; OFF needs a deliberate trigger press. The flip is an instant snap.
 */
export class Switch extends Control {
  on = false;
  /** Reacts to touch-flicks (the cockpit allows it only on the pulsing "next" switch). */
  flickable = true;
  /** Lowest tip height seen per hand since it entered (local y). */
  private low = new Map<Hand, number>();
  onChange: (on: boolean, hand?: Hand) => void = () => {};
  constructor(id: string, label: string) {
    super(id, label);
    this.handle.set(0, 0, 0.02);
    this.aimR = 0.02;
  }
  set(on: boolean, hand?: Hand, silent = false): void {
    if (on === this.on || !this.enabled) return;
    this.on = on;
    this.snap();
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
  override touch(l: THREE.Vector3, hand: Hand): boolean {
    const y0 = this.low.get(hand);
    if (y0 === undefined || l.y < y0) {
      this.low.set(hand, l.y);
      return false;
    }
    if (this.on || !this.flickable || !this.enabled) return false;
    if (l.y - y0 >= FLICK) {
      this.low.set(hand, l.y);
      this.set(true, hand);
      return true;
    }
    return false;
  }
  override leave(hand: Hand): void {
    this.low.delete(hand);
  }
  private snap(): void {
    if (this.moving) this.moving.rotation.x = this.on ? -0.45 : 0.45;
  }
  override tick(_dt: number): void {
    this.snap();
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
  /**
   * Slide: relative drive. Hand travel (m) along the slot for the full 0..1 range; the lever moves
   * from where it was when grabbed (no jump when grabbed off-centre or from a distance).
   * Unset = the handle follows the hand's projection onto the slot.
   */
  span?: number;
  /** Relative drive: hand travel ignored before the lever starts to move (m). */
  deadzone?: number;
}

/** Lever: the grabbing hand is projected onto the lever's one degree of freedom. */
export class Lever extends Control {
  value: number;
  onChange: (v: number, hand?: Hand) => void = () => {};
  private lastDetent = -1;
  private anchor: number | null = null;
  private v0 = 0;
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
  /** Raw DOF coordinate of a local point. */
  private raw(l: THREE.Vector3): number {
    return this.o.mode === 'slide' ? l.y : Math.atan2(l.z, l.y);
  }
  /** Projection of a local point onto the DOF -> value 0..1. */
  project(l: THREE.Vector3): number {
    return clamp((this.raw(l) - this.o.a) / (this.o.b - this.o.a), 0, 1);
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
  override grabStart(hand: Hand): void {
    super.grabStart(hand);
    this.anchor = null;
  }
  override grabMove(l: THREE.Vector3, hand: Hand): void {
    if (!this.enabled) return;
    const span = this.o.span;
    if (!span || this.o.mode !== 'slide') {
      this.setValue(this.project(l), hand);
      return;
    }
    const c = this.raw(l);
    if (this.anchor === null) {
      this.anchor = c;
      this.v0 = this.value;
      return;
    }
    const d = c - this.anchor;
    const eff = Math.sign(d) * Math.max(0, Math.abs(d) - (this.o.deadzone ?? 0));
    this.setValue(this.v0 + (eff / span) * Math.sign(this.o.b - this.o.a), hand);
  }
  override drag(_dx: number, dy: number): void {
    if (this.enabled) this.setValue(this.value - dy * 0.004 * Math.sign(this.o.b - this.o.a || 1) * (this.o.mode === 'arc' ? -1 : 1));
  }
  override grabEnd(): void {
    const hand = this.heldBy ?? undefined;
    super.grabEnd();
    this.anchor = null;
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

/**
 * Guard: a hinged cover (arc lever) that stays open or shut; the button under it (`cover`) works
 * only when open. Guard + button are ONE target with two separate actions: the first trigger
 * press lifts the cover, a second one fires the button, so it can never fire by accident.
 */
export class Guard extends Lever {
  onOpen: (open: boolean) => void = () => {};
  /** The button under the cover. */
  cover: Button | null = null;
  private was = false;
  constructor(id: string, label: string, length = 0.05) {
    // closed = lying flat over the button below the hinge; open = flipped up
    super(id, label, { mode: 'arc', a: Math.PI * 0.95, b: 0.15, length });
    this.aimR = 0.035;
  }
  get open(): boolean {
    return this.value > 0.6;
  }
  override get touchable(): boolean {
    return true;
  }
  /** The pair's zone sits on the button (it does not move when the cover swings). */
  override zoneWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.cover ? this.cover.handleWorld(out) : this.handleWorld(out);
  }
  /** Covers its button: they share one zone. */
  setCover(b: Button): void {
    this.cover = b;
    b.coveredBy = this;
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
  /** Keyboard / desktop: toggle the cover. */
  override poke(hand?: Hand): void {
    this.settle(this.open ? 0 : 1, hand);
  }
  /** Trigger: lift the cover; once it is up, the next press fires the button. */
  override trigger(hand?: Hand): void {
    if (!this.open) this.settle(1, hand);
    else if (this.cover) this.cover.poke(hand);
    else this.settle(0, hand);
  }
  /** With the cover up, the tip can push the button too. */
  override touchAt(world: THREE.Vector3, hand: Hand): boolean {
    return this.open && this.cover ? this.cover.touchAt(world, hand) : false;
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

/** Dead-zoned, normalised axis: 0 inside `dead`, +-1 at `full`. */
const axis = (v: number, dead: number, full: number): number => clamp((Math.sign(v) * Math.max(0, Math.abs(v) - dead)) / (full - dead), -1, 1);
/** The input with the larger magnitude. */
const larger = (a: number, b: number): number => (Math.abs(a) >= Math.abs(b) ? a : b);

/**
 * Stick: pitch / roll follow the wrist tilt OR the hand's offset since the grab (whichever is larger;
 * full at 15 deg or 6 cm, 2 deg deadzone), yaw follows the twist. Smoothed; recentres when let go.
 * Without a hand on it, `pad()` (thumbstick) can drive it.
 */
export class Stick extends Control {
  /** Normalised -1..1, smoothed. pitch = forward (+), roll = right (+), yaw = twist. */
  pitch = 0;
  roll = 0;
  yaw = 0;
  /** Unsmoothed input. */
  readonly want = { pitch: 0, roll: 0, yaw: 0 };
  private q0 = new THREE.Quaternion();
  private p0 = new THREE.Vector3();
  private hasP0 = false;
  private padP = 0;
  private padR = 0;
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
    this.hasP0 = false;
  }
  /** Input from a rotation (stick frame) relative to the grab pose and the hand offset (stick frame, m). */
  setFromRotation(rel: THREE.Quaternion, offset?: THREE.Vector3): void {
    _e.setFromQuaternion(rel, 'YXZ');
    const D = STICK_DEAD;
    const F = STICK_FULL_TILT;
    const dO = (STICK_DEAD / STICK_FULL_TILT) * STICK_FULL_OFFSET;
    const ox = offset?.x ?? 0;
    const oz = offset?.z ?? 0;
    this.want.pitch = larger(axis(-_e.x, D, F), axis(-oz, dO, STICK_FULL_OFFSET));
    this.want.roll = larger(axis(-_e.z, D, F), axis(ox, dO, STICK_FULL_OFFSET));
    this.want.yaw = axis(-_e.y, D, F);
  }
  override grabMove(l: THREE.Vector3, hand: Hand): void {
    if (!this.enabled) return;
    if (!this.hasP0) {
      this.p0.copy(l);
      this.hasP0 = true;
    }
    this.setFromRotation(this.localQuat(hand, _q).multiply(this.q0), _v.copy(l).sub(this.p0));
  }
  override grabEnd(): void {
    super.grabEnd();
    this.want.pitch = this.want.roll = this.want.yaw = 0;
  }
  /** Thumbstick drive for this frame (used only while no hand holds the stick). */
  pad(pitch: number, roll: number): void {
    this.padP = clamp(pitch, -1, 1);
    this.padR = clamp(roll, -1, 1);
  }
  override drag(dx: number, dy: number): void {
    if (!this.enabled) return;
    this.want.roll = clamp(this.want.roll + dx * 0.006, -1, 1);
    this.want.pitch = clamp(this.want.pitch - dy * 0.006, -1, 1);
  }
  override tick(dt: number): void {
    if (!this.heldBy) {
      // let go: recentre (or follow the thumbstick)
      this.want.pitch = this.padP;
      this.want.roll = this.padR;
      this.want.yaw = 0;
    }
    this.padP = this.padR = 0;
    const k = 1 - Math.exp(-dt / STICK_SMOOTH);
    this.pitch += (this.want.pitch - this.pitch) * k;
    this.roll += (this.want.roll - this.roll) * k;
    this.yaw += (this.want.yaw - this.yaw) * k;
    if (!this.heldBy && Math.abs(this.pitch - this.want.pitch) + Math.abs(this.roll - this.want.roll) + Math.abs(this.yaw) < 1e-3) {
      this.pitch = this.want.pitch;
      this.roll = this.want.roll;
      this.yaw = 0;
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

/** Per-hand state of a ControlSet. */
interface HandState {
  /** Touch target locked until the tip leaves its zone. */
  lock: Control | null;
  /** Seconds until the hand can act again. */
  cool: number;
  /** Grip-zone control under the hand last frame (for the hover tick). */
  near: Control | null;
}

/** Runs a group of controls against the hands (VR touch / grab / aim, desktop click / drag). */
export class ControlSet {
  readonly controls: Control[] = [];
  private aimers = new Map<Hand, Aimer>();
  private held = new Map<Hand, Control>();
  private states = new Map<Hand, HandState>();
  private targets: AimTarget[] = [];
  /** What each hand aims at / touches (for highlights). */
  readonly hover = new Map<Hand, Control | null>();

  add<T extends Control>(c: T): T {
    this.controls.push(c);
    return c;
  }
  get(id: string): Control | undefined {
    return this.controls.find((c) => c.id === id);
  }
  /** Sets the hit-zone radius of each control by id. */
  setZones(radii: Map<string, number>): void {
    for (const c of this.controls) {
      const r = radii.get(c.id);
      if (r !== undefined) c.hitR = r;
    }
  }
  releaseAll(): void {
    for (const [hand, c] of this.held) {
      c.grabEnd();
      hand.holding = false;
      hand.captureLook = false;
    }
    this.held.clear();
    for (const [hand, st] of this.states) {
      st.lock?.leave(hand);
      st.lock = st.near = null;
    }
  }

  private state(hand: Hand): HandState {
    let st = this.states.get(hand);
    if (!st) this.states.set(hand, (st = { lock: null, cool: 0, near: null }));
    return st;
  }

  update(dt: number, hands: Hand[], active = true): void {
    const live = active && !inputLock.locked;
    if (!live) {
      this.releaseAll();
      this.hover.clear();
    } else {
      this.targets.length = 0;
      for (const c of this.controls) {
        if (!c.root.visible || c.coveredBy) continue;
        c.zoneWorld(_v);
        this.targets.push({ id: c.id, pos: [_v.x, _v.y, _v.z], r: c.zoneR });
      }
      for (const hand of hands) {
        if (!hand.connected) continue;
        const st = this.state(hand);
        st.cool = Math.max(0, st.cool - dt);
        this.updateHand(hand, st);
      }
    }
    for (const c of this.controls) c.hovered = false;
    for (const c of this.hover.values()) if (c) c.hovered = true;
    for (const c of this.controls) {
      if (c.hoverMesh) c.hoverMesh.visible = c.hovered && c.enabled;
      c.tick(dt);
    }
  }

  private inZone(c: Control, p: THREE.Vector3, extra = 0): boolean {
    return c.root.visible && !c.coveredBy && c.zoneWorld(_v).distanceTo(p) < c.zoneR + extra;
  }

  private updateHand(hand: Hand, st: HandState): void {
    const held = this.held.get(hand);
    if (held) {
      // stays grabbed until grip is let go, wherever the hand drifts
      if (hand.xr) held.grabMove(held.root.worldToLocal(_v.copy(hand.pos)), hand);
      else held.drag(hand.dragX, hand.dragY);
      if (hand.xr ? hand.grabUp : !hand.press) {
        held.grabEnd();
        this.held.delete(hand);
        hand.holding = false;
        hand.captureLook = false;
      }
      hand.label = held.label;
      this.hover.set(hand, held);
      return;
    }
    if (hand.holding) {
      this.hover.set(hand, null);
      return; // busy with something else (a part)
    }
    let aimer = this.aimers.get(hand);
    if (!aimer) this.aimers.set(hand, (aimer = new Aimer()));
    if (hand.xr) {
      // ---- touch channel (controller tip): one locked target until the tip leaves its zone
      if (st.lock && !this.inZone(st.lock, hand.origin, LOCK_HYST)) {
        st.lock.leave(hand);
        st.lock = null;
      }
      if (!st.lock) {
        let best = Infinity;
        for (const c of this.controls) {
          if (!c.touchable || !this.inZone(c, hand.origin)) continue;
          const d = c.zoneWorld(_v).distanceTo(hand.origin) / c.zoneR;
          if (d < best) {
            best = d;
            st.lock = c;
          }
        }
        if (st.lock) hand.tick();
      }
      // ---- grip channel (grip pose): levers, stick, guard drag. Wins only when grip is pressed.
      let near: Control | null = null;
      let bestN = Infinity;
      for (const c of this.controls) {
        if (!c.draggable || !this.inZone(c, hand.pos)) continue;
        const d = c.zoneWorld(_v).distanceTo(hand.pos) / c.zoneR;
        if (d < bestN) {
          bestN = d;
          near = c;
        }
      }
      if (near !== st.near && near && !st.lock) hand.tick();
      st.near = near;
      if (near && hand.grabDown && near.enabled) {
        this.grab(hand, near);
        this.hover.set(hand, near);
        return;
      }
      if (st.lock) {
        const c = st.lock;
        this.hover.set(hand, c);
        hand.label = c.label;
        if (hand.pressDown && st.cool <= 0) {
          c.trigger(hand);
          st.cool = HAND_COOLDOWN;
        } else if (st.cool <= 0 && c.touchAt(hand.origin, hand)) st.cool = HAND_COOLDOWN;
        return;
      }
      if (near) {
        this.hover.set(hand, near);
        hand.label = near.label;
        return;
      }
    }
    // ---- ray: the single closest zone; the highlight shows a frame before anything can act
    const hit = aimer.pick([hand.origin.x, hand.origin.y, hand.origin.z], [hand.dir.x, hand.dir.y, hand.dir.z], this.targets, hand.xr ? 1.2 : 1.5);
    const c = hit ? this.get(hit.id) ?? null : null;
    this.hover.set(hand, c);
    if (!c || !hit) return;
    if (hit.changed) {
      hand.pulse(0.15, 10);
      return;
    }
    hand.label = c.label;
    if (hand.xr) hand.laser = rayLength(hit.t);
    if (!c.enabled) return;
    if (hand.pressDown && c.touchable && st.cool <= 0) {
      c.trigger(hand);
      st.cool = hand.xr ? HAND_COOLDOWN : 0;
    } else if ((hand.xr ? hand.grabDown : hand.pressDown) && c.draggable) this.grab(hand, c);
  }

  private grab(hand: Hand, c: Control): void {
    if (c.heldBy) return;
    const st = this.states.get(hand);
    if (st?.lock) {
      st.lock.leave(hand);
      st.lock = null;
    }
    c.grabStart(hand);
    // anchor relative drives (throttle, stick) on the grab pose itself
    if (hand.xr) c.grabMove(c.root.worldToLocal(_v.copy(hand.pos)), hand);
    this.held.set(hand, c);
    hand.holding = true;
    hand.captureLook = !hand.xr;
    hand.tick();
  }
}
