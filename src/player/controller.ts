/**
 * First-person controller: pointer-lock mouse look, smoothed WASD movement,
 * sprint with stamina, distance-driven head bob with footsteps, movement tilt
 * and a seated mode (crane booth, cockpit). No jump, no visible body.
 *
 * Every feel number is in CONFIG.player.feel / CONFIG.player.stamina; the
 * Settings "Head bob intensity" slider scales bob, sway and every tilt.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Input } from '../core/input';
import { settings } from '../core/settings';
import { storyAudio, type Surface } from '../core/storyAudio';
import { damp } from '../core/tween';

const DEG = Math.PI / 180;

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

/** Steps shaped so the foot-down moment (phase 0) is sharper than the rise. */
function stepShape(phase: number, sharp: number): number {
  const s = Math.abs(Math.sin(Math.PI * phase));
  return (1 - sharp) * s * s + sharp * s;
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
  private shake = 0;
  private fov = CONFIG.player.baseFov;
  /** Horizontal speed in m/s (for audio / HUD). */
  speed = 0;
  /** Standing on the lift deck: carried by its exact height change each frame. */
  onLift = false;

  // ---- feel state
  /** Steps taken (fractional); integer crossings = foot-down. */
  private steps = 0;
  private bobWeight = 0;
  private sprintMix = 0;
  private strafeRoll = 0;
  private turnLean = 0;
  private pitchDip = 0;
  private prevForwardSpeed = 0;
  private accelF = 0;
  private prevYaw = this.yaw;
  /** World-space offset the bob adds to the camera this frame (held part damping). */
  readonly bobOffset = new THREE.Vector3();

  // ---- stamina
  stamina = 1;
  private exhausted = false;
  private sinceSprint = 99;
  private uiAlpha = 0;
  private fullFor = 0;
  sprinting = false;
  private breath = 0;

  /** Seated (crane booth, cockpit): no movement, bob, steps or stamina. */
  seat: Seat | null = null;
  /** The surface footsteps use while riding something (null = ask the world). */
  surfaceOverride: Surface | null = null;

  constructor(private camera: THREE.PerspectiveCamera) {}

  setPose(x: number, z: number, yaw: number, pitch = 0, y = 0): void {
    this.position.set(x, y, z);
    this.yaw = this.targetYaw = this.prevYaw = yaw;
    this.pitch = this.targetPitch = pitch;
    this.velocity.set(0, 0);
    this.vy = 0;
    this.onLift = false;
    this.bobWeight = 0;
    this.strafeRoll = this.turnLean = this.pitchDip = 0;
    this.applyCamera(0);
  }

  /** Sit down (look limited around the seat) or stand up again (null). */
  sit(seat: Seat | null): void {
    this.seat = seat;
    this.velocity.set(0, 0);
    this.speed = 0;
    this.sprinting = false;
    if (seat) {
      this.yaw = this.targetYaw = this.prevYaw = seat.yaw;
      this.pitch = this.targetPitch = seat.pitch;
    }
  }

  /** Small camera kick (part attached, crate landed). */
  addShake(amount: number): void {
    this.shake = Math.max(this.shake, amount);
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
    // ---- ride the lift: move with the deck before anything else (no lag, no jitter)
    this.position.y += world.rideDy(this.position, this.onLift);

    // ---- look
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
      this.seatedFrame(dt);
      return;
    }

    // ---- move
    const S = P.stamina;
    const axis = active ? input.moveAxis() : { x: 0, y: 0 };
    const len = Math.hypot(axis.x, axis.y);
    if (this.exhausted && this.stamina >= S.resumeAt) this.exhausted = false;
    const wantSprint = active && input.isDown('sprint') && axis.y > 0 && !this.exhausted;
    // sprint speed eases out as the stamina runs dry instead of stopping abruptly
    const ease = THREE.MathUtils.smoothstep(this.stamina, 0, S.easeOut);
    const top = wantSprint ? P.walkSpeed + (P.sprintSpeed - P.walkSpeed) * ease : P.walkSpeed;
    let wx = 0;
    let wz = 0;
    if (len > 0) {
      const fx = -Math.sin(this.yaw);
      const fz = -Math.cos(this.yaw);
      const rx = Math.cos(this.yaw);
      const rz = -Math.sin(this.yaw);
      wx = ((fx * axis.y + rx * axis.x) / len) * top;
      wz = ((fz * axis.y + rz * axis.x) / len) * top;
    }
    const k = damp(len > 0 ? P.accel : P.decel, dt);
    this.velocity.x += (wx - this.velocity.x) * k;
    this.velocity.y += (wz - this.velocity.y) * k;
    const before = { x: this.position.x + this.velocity.x * dt, z: this.position.z + this.velocity.y * dt };
    this.position.x = before.x;
    this.position.z = before.z;
    world.constrain(this.position, this.position.y);
    // kill velocity into walls so the player does not "stick" and slide later
    if (Math.abs(before.x - this.position.x) > 1e-5) this.velocity.x *= 0.5;
    if (Math.abs(before.z - this.position.z) > 1e-5) this.velocity.y *= 0.5;
    this.speed = this.velocity.length();

    // ---- ground (floor or lift deck)
    const ground = world.groundAt(this.position.x, this.position.z, this.position.y);
    if (this.position.y > ground + 0.02) {
      this.vy -= P.gravity * dt;
      this.position.y = Math.max(ground, this.position.y + this.vy * dt);
    } else {
      this.vy = 0;
      const diff = ground - this.position.y;
      this.position.y = diff < 0.03 ? ground : this.position.y + diff * damp(20, dt);
    }
    this.onLift = world.onPlatform(this.position);

    // ---- stamina
    this.sprinting = wantSprint && this.speed > P.walkSpeed * 0.9;
    this.updateStamina(dt);

    // ---- head bob: distance driven
    const F = P.feel;
    const sprintTarget = THREE.MathUtils.clamp((this.speed - P.walkSpeed) / (P.sprintSpeed - P.walkSpeed), 0, 1);
    this.sprintMix += (sprintTarget - this.sprintMix) * damp(5, dt);
    const stepLen = THREE.MathUtils.lerp(F.stepWalk, F.stepSprint, this.sprintMix);
    const before0 = this.steps;
    const grounded = this.vy === 0;
    if (grounded) this.steps += (this.speed * dt) / stepLen;
    // amplitude fades in with speed; settles back to centre (~settleTime) when stopping
    const wTarget = grounded ? THREE.MathUtils.smoothstep(this.speed, 0.3, P.walkSpeed * 0.8) : 0;
    const rate = wTarget > this.bobWeight ? F.bobFadeIn : 3 / F.settleTime;
    this.bobWeight += (wTarget - this.bobWeight) * damp(rate, dt);
    // footstep exactly at the lowest point of each step
    if (Math.floor(this.steps) > Math.floor(before0) && this.speed > 0.6) {
      storyAudio.footstep(this.surfaceOverride ?? world.surfaceAt(this.position), this.sprintMix);
    }

    // ---- tilts
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const vRight = this.velocity.x * Math.cos(this.yaw) - this.velocity.y * Math.sin(this.yaw);
    const vFwd = this.velocity.x * fwdX + this.velocity.y * fwdZ;
    const strafeMax = THREE.MathUtils.lerp(F.strafeRollWalk, F.strafeRollSprint, this.sprintMix) * DEG;
    const strafeTarget = -THREE.MathUtils.clamp(vRight / P.walkSpeed, -1, 1) * strafeMax;
    this.strafeRoll += (strafeTarget - this.strafeRoll) * damp(F.tiltRate, dt);
    // forward pitch dip when starting to move, settle back when stopping
    const a = dt > 0 ? (vFwd - this.prevForwardSpeed) / dt : 0;
    this.prevForwardSpeed = vFwd;
    this.accelF += (a - this.accelF) * damp(10, dt);
    const dipTarget = -THREE.MathUtils.clamp(this.accelF * F.pitchDip, -F.pitchDipMax, F.pitchDipMax) * DEG;
    this.pitchDip += (dipTarget - this.pitchDip) * damp(F.tiltRate, dt);
    // turning hard while sprinting leans into the turn
    const yawRate = dt > 0 ? Math.atan2(Math.sin(this.yaw - this.prevYaw), Math.cos(this.yaw - this.prevYaw)) / dt : 0;
    this.prevYaw = this.yaw;
    const leanTarget = THREE.MathUtils.clamp(yawRate * F.turnLean, -F.turnLeanMax, F.turnLeanMax) * DEG * this.sprintMix;
    this.turnLean += (leanTarget - this.turnLean) * damp(F.tiltRate, dt);

    // ---- sprint FOV (smoothed)
    const targetFov = P.baseFov + P.sprintFovBoost * this.sprintMix;
    this.fov += (targetFov - this.fov) * damp(P.fovLerp, dt);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
    this.applyCamera(dt);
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

  /** Seated: the camera sits at the seat; only look, shake and the stamina recovering. */
  private seatedFrame(dt: number): void {
    this.bobWeight = 0;
    this.strafeRoll = this.turnLean = this.pitchDip = 0;
    this.speed = 0;
    this.sprinting = false;
    this.updateStamina(dt);
    const s = this.seat!;
    let sx = 0;
    let sy = 0;
    if (this.shake > 0.0005) {
      sx = (Math.random() - 0.5) * this.shake;
      sy = (Math.random() - 0.5) * this.shake;
      this.shake *= Math.exp(-14 * dt);
    }
    this.bobOffset.set(0, 0, 0);
    this.camera.position.set(s.eye.x + sx, s.eye.y + sy, s.eye.z);
    this.camera.rotation.set(this.pitch + sy * 0.3, this.yaw + sx * 0.3, 0, 'YXZ');
    if (Math.abs(this.camera.fov - CONFIG.player.baseFov) > 0.01) {
      this.fov = this.camera.fov = CONFIG.player.baseFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private applyCamera(dt: number): void {
    const P = CONFIG.player;
    const F = P.feel;
    const k = settings.headBob;
    const w = this.bobWeight * k;
    const m = this.sprintMix;
    const phase = this.steps % 1;
    const dip = -THREE.MathUtils.lerp(F.bobWalk, F.bobSprint, m) * (1 - stepShape(phase, F.footSharpness)) * w;
    // one sway cycle per two steps: over the left foot, then the right
    const swayS = Math.sin(Math.PI * this.steps);
    const sway = THREE.MathUtils.lerp(F.swayWalk, F.swaySprint, m) * swayS * w;
    const roll = -THREE.MathUtils.lerp(F.rollWalk, F.rollSprint, m) * DEG * swayS * w;
    let sx = 0;
    let sy = 0;
    if (this.shake > 0.0005) {
      sx = (Math.random() - 0.5) * this.shake;
      sy = (Math.random() - 0.5) * this.shake;
      this.shake *= Math.exp(-14 * dt);
    }
    const cx = Math.cos(this.yaw);
    const sz = -Math.sin(this.yaw);
    this.bobOffset.set(cx * sway, dip, sz * sway);
    this.camera.position.set(
      this.position.x + this.bobOffset.x + sx,
      this.position.y + P.eyeHeight + dip + sy,
      this.position.z + this.bobOffset.z,
    );
    this.camera.rotation.set(
      this.pitch + (this.pitchDip * k) + sy * 0.3,
      this.yaw + sx * 0.3,
      roll + (this.strafeRoll + this.turnLean) * k,
      'YXZ',
    );
  }
}
