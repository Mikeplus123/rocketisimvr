/**
 * Input-agnostic hands. Gameplay only sees `Hand`: a pointing ray, a grip pose and the
 * events grab / release / press / twist. Desktop = one hand driven by the camera
 * (hold left click = carry / drag, click = poke, wheel / Q / E = turn, right click = throw); VR = two controllers.
 */
import * as THREE from 'three';
import type { Input } from '../core/input';

export type HandId = 'desk' | 'left' | 'right';

export class Hand {
  /** Pointing ray (world). */
  readonly origin = new THREE.Vector3();
  readonly dir = new THREE.Vector3(0, 0, -1);
  /** Grip pose (world): where a held thing sits. */
  readonly pos = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();
  grabDown = false;
  grabUp = false;
  press = false;
  pressDown = false;
  pressUp = false;
  /** Twist input this frame (rad). */
  twist = 0;
  stickX = 0;
  stickY = 0;
  /** Menu button (VR: X / A released after a short press, desktop: Tab). */
  menuDown = false;
  /** VR: X / A held for one second. */
  menuHold = false;
  /** VR: B / Y pressed (system menu). */
  altDown = false;
  /** VR: B / Y held for 0.6 s (comfort settings). */
  altHold = false;
  /** Set by gameplay while this hand carries something (desktop E then releases). */
  holding = false;
  /** Gameplay wants the thumbstick for twisting (no snap turn / walking on this hand). */
  captureStick = false;
  /** Desktop: right click while carrying = throw. */
  throwDown = false;
  /** Desktop: a dragged control wants the mouse (no camera look); deltas arrive in dragX / dragY (px). */
  captureLook = false;
  dragX = 0;
  dragY = 0;
  /** Label shown at the hand (VR) or under the centre dot (desktop). */
  label = '';
  /** Distance to draw the laser to (0 = hidden). */
  laser = 0;
  connected = false;
  private grabWas = false;
  private pressWas = false;
  private menuWas = false;
  pulse: (strength: number, ms: number) => void = () => {};

  constructor(readonly id: HandId, readonly xr: boolean) {}

  private menuT = 0;
  private menuFired = false;
  private altWas = false;
  private altT = 0;
  private altFired = false;

  /** Feed raw button states; derives the edges (short press vs. 1 s hold on the menu button). */
  feed(grab: boolean, press: boolean, menu: boolean, alt = false, dt = 0): void {
    this.grabDown = grab && !this.grabWas;
    this.grabUp = !grab && this.grabWas;
    this.pressDown = press && !this.pressWas;
    this.pressUp = !press && this.pressWas;
    this.altDown = this.altHold = false;
    if (alt) {
      this.altT += dt;
      if (this.altT >= 0.6 && !this.altFired) this.altFired = this.altHold = true;
    } else {
      if (this.altWas && !this.altFired) this.altDown = true;
      this.altT = 0;
      this.altFired = false;
    }
    this.menuDown = this.menuHold = false;
    if (menu) {
      this.menuT += dt;
      if (this.menuT >= 1 && !this.menuFired) {
        this.menuFired = true;
        this.menuHold = true;
      }
    } else {
      if (this.menuWas && !this.menuFired) this.menuDown = true;
      this.menuT = 0;
      this.menuFired = false;
    }
    this.press = press;
    this.grabWas = grab;
    this.pressWas = press;
    this.menuWas = menu;
    this.altWas = alt;
  }

  clear(): void {
    this.grabDown = this.grabUp = this.pressDown = this.pressUp = this.menuDown = this.menuHold = this.altDown = this.altHold = this.press = false;
    this.twist = this.stickX = this.stickY = 0;
  }

  /** Light tick (hover / snap preview). */
  tick(): void {
    this.pulse(0.25, 20);
  }

  /** Strong thump (snap / lock / press). */
  thump(): void {
    this.pulse(0.9, 60);
  }
}

const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();

/** Desktop: the camera is the hand. Call before the player controller consumes the mouse. */
export function updateDesktopHand(hand: Hand, camera: THREE.Camera, input: Input, active: boolean): void {
  hand.connected = true;
  camera.getWorldPosition(hand.origin);
  camera.getWorldQuaternion(hand.quat);
  _f.set(0, 0, -1).applyQuaternion(hand.quat);
  _r.set(1, 0, 0).applyQuaternion(hand.quat);
  _u.set(0, 1, 0).applyQuaternion(hand.quat);
  hand.dir.copy(_f);
  hand.pos.copy(hand.origin).addScaledVector(_f, 0.55).addScaledVector(_r, 0.2).addScaledVector(_u, -0.14);
  if (!active) {
    hand.clear();
    return;
  }
  // hold left click = carry / drag; a click is also a poke. Right click = throw.
  const click = input.isDown('primary');
  hand.pressDown = input.wasPressed('primary');
  hand.pressUp = hand.press && !click;
  hand.grabDown = hand.pressDown;
  hand.grabUp = hand.pressUp;
  hand.press = click;
  hand.throwDown = input.wasPressed('secondary');
  hand.dragX = hand.dragY = 0;
  if (hand.captureLook && click) {
    const d = input.consumeLook();
    hand.dragX = d.x;
    hand.dragY = d.y;
  }
  hand.menuDown = input.wasPressed('close');
  hand.twist = input.consumeWheel() * (Math.PI / 12);
  // Q / E turn the carried thing
  if (hand.holding) hand.twist += ((input.isDown('interact') ? 1 : 0) - (input.isDown('symmetry') ? 1 : 0)) * 0.04;
  if (input.isDown('detach')) hand.twist += input.consumeLook().x * 0.012;
}
