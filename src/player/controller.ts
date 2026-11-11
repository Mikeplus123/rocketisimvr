/**
 * First-person controller: pointer-lock mouse look, smoothed WASD movement,
 * sprint with a small FOV push, subtle head bob. No jump, no visible body.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Input } from '../core/input';
import { settings } from '../core/settings';
import { damp } from '../core/tween';
import type { World } from '../world/world';

export class PlayerController {
  /** Feet position. */
  readonly position = new THREE.Vector3(CONFIG.world.spawn.x, 0, CONFIG.world.spawn.z);
  yaw = CONFIG.world.spawn.yaw;
  pitch = 0;
  private targetYaw = this.yaw;
  private targetPitch = 0;
  private velocity = new THREE.Vector2();
  private vy = 0;
  private bobPhase = 0;
  private bobAmount = 0;
  private shake = 0;
  private fov = CONFIG.player.baseFov;
  /** Horizontal speed in m/s (for audio / HUD). */
  speed = 0;
  /** Standing on the lift deck: carried by its exact height change each frame. */
  onLift = false;

  constructor(private camera: THREE.PerspectiveCamera) {}

  setPose(x: number, z: number, yaw: number, pitch = 0, y = 0): void {
    this.position.set(x, y, z);
    this.yaw = this.targetYaw = yaw;
    this.pitch = this.targetPitch = pitch;
    this.velocity.set(0, 0);
    this.vy = 0;
    this.onLift = false;
    this.applyCamera(0);
  }

  /** Small camera kick (part attached, crate landed). */
  addShake(amount: number): void {
    this.shake = Math.max(this.shake, amount);
  }

  /** Unit vector the player is looking along. */
  forward(out: THREE.Vector3): THREE.Vector3 {
    return out.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
  }

  update(dt: number, input: Input, world: World, active: boolean): void {
    const P = CONFIG.player;
    // ---- ride the lift: move with the deck before anything else (no lag, no jitter)
    const el = world.elevator;
    if (this.onLift || (el.lastDy !== 0 && el.inside(this.position.x, this.position.z) && Math.abs(this.position.y - (el.deckY() - el.lastDy)) < 0.05)) {
      this.position.y += el.lastDy;
    }
    // ---- look
    if (active) {
      const look = input.consumeLook();
      const sens = P.mouseSensitivity * settings.sensitivity;
      this.targetYaw -= look.x * sens;
      this.targetPitch = Math.max(-P.maxPitch, Math.min(P.maxPitch, this.targetPitch - look.y * sens));
    }
    if (settings.mouseSmoothing) {
      const k = damp(P.smoothingRate, dt);
      this.yaw += (this.targetYaw - this.yaw) * k;
      this.pitch += (this.targetPitch - this.pitch) * k;
    } else {
      this.yaw = this.targetYaw;
      this.pitch = this.targetPitch;
    }

    // ---- move
    const axis = active ? input.moveAxis() : { x: 0, y: 0 };
    const len = Math.hypot(axis.x, axis.y);
    const sprint = active && input.isDown('sprint') && axis.y > 0;
    const top = sprint ? P.sprintSpeed : P.walkSpeed;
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
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.y * dt;
    const before = { x: this.position.x, z: this.position.z };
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
    this.onLift = world.elevator.standsOn(this.position.x, this.position.z, this.position.y);

    // ---- camera feel
    const moving = Math.min(1.3, this.speed / P.walkSpeed);
    this.bobAmount += (moving - this.bobAmount) * damp(6, dt);
    this.bobPhase += this.speed * P.bobFrequency * dt * 0.42;
    const targetFov = P.baseFov + (sprint && this.speed > P.walkSpeed * 0.8 ? P.sprintFovBoost : 0);
    this.fov += (targetFov - this.fov) * damp(P.fovLerp, dt);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
    this.applyCamera(dt);
  }

  private applyCamera(dt: number): void {
    const P = CONFIG.player;
    const bobY = Math.sin(this.bobPhase * Math.PI * 2) * P.bobAmplitude * this.bobAmount;
    const bobX = Math.cos(this.bobPhase * Math.PI) * P.bobAmplitude * 0.5 * this.bobAmount;
    let sx = 0;
    let sy = 0;
    if (this.shake > 0.0005) {
      sx = (Math.random() - 0.5) * this.shake;
      sy = (Math.random() - 0.5) * this.shake;
      this.shake *= Math.exp(-14 * dt);
    }
    this.camera.position.set(
      this.position.x + Math.cos(this.yaw) * bobX + sx,
      this.position.y + P.eyeHeight + bobY + sy,
      this.position.z - Math.sin(this.yaw) * bobX,
    );
    this.camera.rotation.set(this.pitch + sy * 0.3, this.yaw + sx * 0.3, 0, 'YXZ');
  }
}
