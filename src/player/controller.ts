/**
 * First-person controller: pointer-lock mouse look, WASD movement with a
 * sense of mass, sprint with stamina and a seated mode (crane booth, cockpit,
 * the car). No jump, no visible body.
 *
 * The camera itself is owned by CameraRig (player/cameraRig.ts): this file
 * only hands it the eye position, yaw and pitch. There is no head-bob, tilt,
 * sway or roll code here.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Input } from '../core/input';
import { settings } from '../core/settings';
import { storyAudio, type Surface } from '../core/storyAudio';
import { damp } from '../core/tween';
import { CameraRig } from './cameraRig';

/** What the player walks in (the facility, the field). */
export interface WalkWorld {
  groundAt(x: number, z: number, feetY: number): number;
  /** Pushes the player out of walls / props. */
  constrain(p: { x: number; z: number }, feetY: number): void;
  /** Height change of a moving platform carrying the player this frame (0 if none). */
  rideDy(p: THREE.Vector3, onPlatform: boolean): number;
  /** Standing on a moving platform (the lift deck). */
  onPlatform(p: THREE.Vector3): boolean;
  /** Surface under the feet (footstep sound). */
  surfaceAt(p: THREE.Vector3): Surface;
}

/** A seat: the camera is fixed here and the look is limited around `yaw`. */
export interface Seat {
  /** Eye position (world). */
  eye: THREE.Vector3;
  yaw: number;
  pitch: number;
  /** Look limits relative to yaw / absolute pitch (rad). */
  yawRange: number;
  pitchMin: number;
  pitchMax: number;
}

export class PlayerController {
  /** Feet position. */
  readonly position = new THREE.Vector3(CONFIG.world.spawn.x, 0, CONFIG.world.spawn.z);
  yaw = CONFIG.world.spawn.yaw;
  pitch = 0;
  private targetYaw = this.yaw;
  private targetPitch = 0;
  private velocity = new THREE.Vector2();
  private vy = 0;
  private fov = CONFIG.player.baseFov;
  /** Horizontal speed in m/s (for audio / HUD). */
  speed = 0;
  /** Standing on the lift deck: carried by its exact height change each frame. */
  onLift = false;
  private sprintMix = 0;
  readonly rig: CameraRig;
  /** World-space offset the rig's bob adds to the camera this frame (held part damping). */
  readonly bobOffset = new THREE.Vector3();
  private eye = new THREE.Vector3();
  private world: WalkWorld | null = null;

  // ---- stamina
  stamina = 1;
  private exhausted = false;
  private sinceSprint = 99;
  private uiAlpha = 0;
  private fullFor = 0;
  sprinting = false;
  private breath = 0;

  /** Seated (crane booth, cockpit, car): no movement, bob, steps or stamina. */
  seat: Seat | null = null;
  /** The surface footsteps use while riding something (null = ask the world). */
  surfaceOverride: Surface | null = null;
  /** Speed limit factor (carrying something heavy, hurt). */
  speedScale = 1;

  constructor(private camera: THREE.PerspectiveCamera) {
    this.rig = new CameraRig(camera);
    // footsteps are fired by the rig at the foot contact, so sound and bob are the same event
    this.rig.onFootstep = (sprint) => {
      if (this.world) storyAudio.footstep(this.surfaceOverride ?? this.world.surfaceAt(this.position), sprint);
    };
  }

  setPose(x: number, z: number, yaw: number, pitch = 0, y = 0): void {
    this.position.set(x, y, z);
    this.yaw = this.targetYaw = yaw;
    this.pitch = this.targetPitch = pitch;
    this.velocity.set(0, 0);
    this.vy = 0;
    this.onLift = false;
    this.rig.reset();
    this.applyCamera(0, true);
  }

  /** Sit down (look limited around the seat) or stand up again (null). */
  sit(seat: Seat | null): void {
    this.seat = seat;
    this.velocity.set(0, 0);
    this.speed = 0;
    this.sprinting = false;
    if (seat) {
      this.yaw = this.targetYaw = seat.yaw;
      this.pitch = this.targetPitch = seat.pitch;
    }
  }

  /** Small camera shake (part attached, crate landed). */
  addShake(amount: number): void {
    this.rig.addShake(amount);
  }

  /** Unit vector the player is looking along. */
  forward(out: THREE.Vector3): THREE.Vector3 {
    return out.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
  }

  /** Stamina line: fraction left, visibility 0..1, low flag. */
  staminaUi(): { k: number; alpha: number; low: boolean } {
    const S = CONFIG.player.stamina;
    return { k: this.stamina, alpha: this.uiAlpha, low: this.stamina < S.low || this.exhausted };
  }

  update(dt: number, input: Input, world: WalkWorld, active: boolean): void {
    const P = CONFIG.player;
    this.world = world;
    // ---- ride the lift: move with the deck before anything else (no lag, no jitter)
    this.position.y += world.rideDy(this.position, this.onLift);

    // ---- look (crisp: optional light smoothing only)
    if (active) {
      const look = input.consumeLook();
      const sens = P.mouseSensitivity * settings.sensitivity;
      this.targetYaw -= look.x * sens;
      this.targetPitch = Math.max(-P.maxPitch, Math.min(P.maxPitch, this.targetPitch - look.y * sens));
    }
    if (this.seat) {
      const s = this.seat;
      const rel = Math.atan2(Math.sin(this.targetYaw - s.yaw), Math.cos(this.targetYaw - s.yaw));
      this.targetYaw = s.yaw + Math.max(-s.yawRange, Math.min(s.yawRange, rel));
      this.targetPitch = Math.max(s.pitchMin, Math.min(s.pitchMax, this.targetPitch));
    }
    if (settings.mouseSmoothing) {
      const k = damp(P.smoothingRate, dt);
      this.yaw += (this.targetYaw - this.yaw) * k;
      this.pitch += (this.targetPitch - this.pitch) * k;
    } else {
      this.yaw = this.targetYaw;
      this.pitch = this.targetPitch;
    }

    if (this.seat) {
      this.speed = 0;
      this.sprinting = false;
      this.updateStamina(dt);
      this.setFov(P.baseFov, dt, true);
      this.applyCamera(dt, true);
      return;
    }

    // ---- move: constant acceleration towards the wanted velocity (mass), slower when reversing
    const S = P.stamina;
    const axis = active ? input.moveAxis() : { x: 0, y: 0 };
    const len = Math.hypot(axis.x, axis.y);
    if (this.exhausted && this.stamina >= S.resumeAt) this.exhausted = false;
    const wantSprint = active && input.isDown('sprint') && axis.y > 0 && !this.exhausted;
    // sprint speed eases out as the stamina runs dry instead of stopping abruptly
    const ease = THREE.MathUtils.smoothstep(this.stamina, 0, S.easeOut);
    const top = (wantSprint ? P.walkSpeed + (P.sprintSpeed - P.walkSpeed) * ease : P.walkSpeed) * this.speedScale;
    let wx = 0;
    let wz = 0;
    if (len > 0) {
      const fx = -Math.sin(this.yaw);
      const fz = -Math.cos(this.yaw);
      const rx = Math.cos(this.yaw);
      const rz = -Math.sin(this.yaw);
      // backwards and sideways are a little slower than forwards
      const dirScale = axis.y < 0 ? 0.75 : axis.y === 0 ? 0.88 : 1;
      wx = ((fx * axis.y + rx * axis.x) / len) * top * dirScale;
      wz = ((fz * axis.y + rz * axis.x) / len) * top * dirScale;
    }
    const cur = this.velocity.length();
    // full speed in accelTime, full stop in decelTime (whatever the top speed is)
    let rate = len > 0 ? Math.max(top, P.walkSpeed) / P.accelTime : Math.max(cur, P.walkSpeed) / P.decelTime;
    if (len > 0 && cur > 0.5) {
      // changing direction: the body has to be turned around first
      const along = (this.velocity.x * wx + this.velocity.y * wz) / (cur * Math.hypot(wx, wz) + 1e-6);
      if (along < 0.7) rate *= P.turnFactor;
    }
    const dx = wx - this.velocity.x;
    const dz = wz - this.velocity.y;
    const dist = Math.hypot(dx, dz);
    const stepV = rate * dt;
    if (dist <= stepV) this.velocity.set(wx, wz);
    else {
      this.velocity.x += (dx / dist) * stepV;
      this.velocity.y += (dz / dist) * stepV;
    }
    const before = { x: this.position.x + this.velocity.x * dt, z: this.position.z + this.velocity.y * dt };
    this.position.x = before.x;
    this.position.z = before.z;
    world.constrain(this.position, this.position.y);
    // kill velocity into walls so the player does not "stick" and slide later
    if (Math.abs(before.x - this.position.x) > 1e-5) this.velocity.x *= 0.5;
    if (Math.abs(before.z - this.position.z) > 1e-5) this.velocity.y *= 0.5;
    this.speed = this.velocity.length();

    // ---- ground (floor, stairs or lift deck)
    const ground = world.groundAt(this.position.x, this.position.z, this.position.y);
    if (this.position.y > ground + 0.3) {
      this.vy -= P.gravity * dt;
      this.position.y = Math.max(ground, this.position.y + this.vy * dt);
    } else {
      this.vy = 0;
      const diff = ground - this.position.y;
      this.position.y = Math.abs(diff) < 0.004 ? ground : this.position.y + diff * damp(18, dt);
    }
    this.onLift = world.onPlatform(this.position);

    // ---- stamina
    this.sprinting = wantSprint && this.speed > P.walkSpeed * 0.9;
    this.updateStamina(dt);

    const sprintTarget = THREE.MathUtils.clamp((this.speed - P.walkSpeed) / (P.sprintSpeed - P.walkSpeed), 0, 1);
    this.sprintMix += (sprintTarget - this.sprintMix) * damp(5, dt);
    this.setFov(P.baseFov + P.sprintFovBoost * this.sprintMix, dt, false);
    this.applyCamera(dt, false);
  }

  private setFov(target: number, dt: number, snap: boolean): void {
    this.fov = snap ? target : this.fov + (target - this.fov) * damp(CONFIG.player.fovLerp, dt);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  private updateStamina(dt: number): void {
    const S = CONFIG.player.stamina;
    if (this.sprinting) {
      this.stamina = Math.max(0, this.stamina - dt / S.sprintSeconds);
      this.sinceSprint = 0;
      if (this.stamina <= 0) this.exhausted = true;
    } else {
      this.sinceSprint += dt;
      if (this.sinceSprint > S.regenDelay) {
        const walking = this.speed > 0.5 ? S.regenWalk : 1;
        this.stamina = Math.min(1, this.stamina + (dt / S.regenSeconds) * walking);
      }
    }
    // the line: fades in with sprinting, out a moment after stamina is full again
    this.fullFor = this.stamina >= 1 && !this.sprinting ? this.fullFor + dt : 0;
    let want: number;
    if (this.sprinting || this.stamina < 1) want = 1;
    else want = this.fullFor < S.hideDelay && this.uiAlpha > 0 ? 1 : 0;
    this.uiAlpha += (want - this.uiAlpha) * damp(want > this.uiAlpha ? 10 : 4, dt);
    if (this.uiAlpha < 0.003) this.uiAlpha = 0;
    // heavy breathing when low, fading out as it recovers
    const b = THREE.MathUtils.clamp((S.breathFrom - this.stamina) / S.breathFrom, 0, 1) * (this.exhausted ? 1 : 0.8);
    this.breath += (b - this.breath) * damp(b > this.breath ? 3 : 0.8, dt);
    storyAudio.setBreathing(this.breath);
  }

  /** Hands the pose to the camera rig (the only writer of the camera transform). */
  private applyCamera(dt: number, still: boolean): void {
    if (this.seat) this.eye.copy(this.seat.eye);
    else this.eye.set(this.position.x, this.position.y + CONFIG.player.eyeHeight, this.position.z);
    this.rig.update(dt, {
      eye: this.eye, yaw: this.yaw, pitch: this.pitch,
      speed: this.speed, sprint: this.sprintMix, grounded: this.vy === 0, still: still || !!this.seat,
    });
    this.bobOffset.set(0, this.rig.bobY, 0);
  }
}
