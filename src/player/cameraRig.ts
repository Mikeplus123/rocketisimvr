/**
 * CameraRig: the ONLY code that sets the first-person camera's position and
 * rotation (mouse look comes in as yaw / pitch from the controller). There is
 * no tilt, sway or roll system any more: roll is always exactly 0 while
 * walking (asserted in dev runs).
 *
 * What it adds on top of the eye position:
 *   - a very subtle vertical bob tied to distance walked (CONFIG.player.rig:
 *     0.012 m walking, 0.025 m sprinting, peak to peak), low-passed;
 *   - a tiny dip on each foot contact (a damped spring), which is also when
 *     the footstep callback fires, so sound and motion are one event;
 *   - a soft settle when stopping (the bob weight fades, the spring rests);
 *   - short decaying kicks (part attached, door shoved) and shake.
 * No sideways motion. A cinematic may take the camera over for a while
 * (`cinematic`), then the rig eases back.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { settings } from '../core/settings';

export interface RigInput {
  /** Eye position without any effects. */
  eye: THREE.Vector3;
  yaw: number;
  pitch: number;
  /** Horizontal speed (m/s), 0..1 blend towards sprint, feet on the ground. */
  speed: number;
  sprint: number;
  grounded: boolean;
  /** Seated / riding: no bob at all. */
  still?: boolean;
}

export interface RigSample {
  t: number;
  y: number;
  roll: number;
  speed: number;
}

export class CameraRig {
  /** Steps taken (fractional); each integer crossing is a foot contact. */
  steps = 0;
  /** Vertical offset added this frame (m) - held items damp against it. */
  bobY = 0;
  onFootstep: ((sprint: number) => void) | null = null;
  /** Takes the camera over completely (opening shots). Return false to release it. */
  cinematic: ((cam: THREE.PerspectiveCamera, dt: number) => boolean) | null = null;
  private weight = 0;
  private filtered = 0;
  private dip = 0;
  private dipV = 0;
  private shake = 0;
  private kickPitch = 0;
  private kickYaw = 0;
  private kickY = 0;
  private time = 0;
  private rec: RigSample[] | null = null;
  private readonly dev = new URLSearchParams(location.search).has('debug');

  constructor(readonly camera: THREE.PerspectiveCamera) {}

  reset(): void {
    this.weight = this.filtered = this.dip = this.dipV = this.bobY = 0;
    this.shake = this.kickPitch = this.kickYaw = this.kickY = 0;
  }

  /** Random shake that dies out in ~0.2 s (m of amplitude). */
  addShake(amount: number): void {
    this.shake = Math.max(this.shake, amount);
  }

  /** A directed kick that springs back: pitch / yaw in radians, y in metres. */
  kick(pitch: number, yaw = 0, y = 0): void {
    this.kickPitch += pitch;
    this.kickYaw += yaw;
    this.kickY += y;
  }

  /** Dev: record camera height / roll for `seconds` (see scripts/scenes/feel.mjs). */
  record(on: boolean): RigSample[] {
    const out = this.rec ?? [];
    this.rec = on ? [] : null;
    return out;
  }

  update(dt: number, s: RigInput): void {
    const R = CONFIG.player.rig;
    const cam = this.camera;
    this.time += dt;
    if (this.cinematic) {
      // cleared while it runs, so a cinematic may end itself by posing the player
      const c = this.cinematic;
      this.cinematic = null;
      if (c(cam, dt)) {
        this.cinematic = c;
        return;
      }
    }
    const k = settings.headBob;

    // ---- steps: distance driven
    const stepLen = R.stepWalk + (R.stepSprint - R.stepWalk) * s.sprint;
    const moving = s.grounded && !s.still && s.speed > 0.4;
    const before = this.steps;
    if (moving) this.steps += (s.speed * dt) / stepLen;
    if (Math.floor(this.steps) > Math.floor(before)) {
      // foot contact: tiny downward impulse + the footstep sound
      this.dipV -= (R.contactDip + (R.contactDipSprint - R.contactDip) * s.sprint) * R.dipFreq;
      this.onFootstep?.(s.sprint);
    }
    // weight fades in with speed, settles softly when stopping
    const wWant = moving ? THREE.MathUtils.smoothstep(s.speed, 0.4, CONFIG.player.walkSpeed * 0.85) : 0;
    this.weight += (wWant - this.weight) * (1 - Math.exp(-(wWant > this.weight ? R.fadeIn : R.settle) * dt));
    const amp = (R.bobWalk + (R.bobSprint - R.bobWalk) * s.sprint) * this.weight;
    // lowest at the contact (phase 0), highest mid-step; peak to peak = amp
    const raw = -amp * 0.5 * (1 + Math.cos(2 * Math.PI * (this.steps % 1)));
    this.filtered += (raw - this.filtered) * (1 - Math.exp(-R.lowPass * dt));
    // contact dip: critically damped spring back to 0
    const w = R.dipFreq;
    this.dipV += (-w * w * this.dip - 2 * w * this.dipV) * dt;
    this.dip += this.dipV * dt;
    if (!s.grounded || s.still) {
      this.dip *= Math.exp(-10 * dt);
      this.dipV *= Math.exp(-10 * dt);
    }
    this.bobY = (this.filtered + this.dip) * k;

    // ---- kicks and shake (decay; never any roll)
    const kd = Math.exp(-9 * dt);
    this.kickPitch *= kd;
    this.kickYaw *= kd;
    this.kickY *= kd;
    let sx = 0;
    let sy = 0;
    if (this.shake > 0.0005) {
      sx = (Math.random() - 0.5) * this.shake;
      sy = (Math.random() - 0.5) * this.shake;
      this.shake *= Math.exp(-14 * dt);
    }

    cam.position.set(s.eye.x, s.eye.y + this.bobY + this.kickY + sy, s.eye.z);
    if (sx) cam.position.x += Math.cos(s.yaw) * sx, cam.position.z -= Math.sin(s.yaw) * sx;
    cam.rotation.set(s.pitch + this.kickPitch + sy * 0.3, s.yaw + this.kickYaw + sx * 0.3, 0, 'YXZ');

    if (this.dev && cam.rotation.z !== 0) console.error('[camera rig] roll must be 0, got', cam.rotation.z);
    this.rec?.push({ t: this.time, y: cam.position.y - s.eye.y, roll: cam.rotation.z, speed: s.speed });
  }
}
