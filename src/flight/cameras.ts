/**
 * Flight cameras:
 *  - chase:   smooth follow, mouse orbits around the rocket, wheel zooms
 *  - onboard: bolted to the side of the rocket looking down the body
 *  - ground:  tracking camera near the pad with a telephoto zoom
 * Camera shake grows with thrust and dynamic pressure and fades in space.
 */
import * as THREE from 'three';
import { GROUND_DROP } from './frame';
import type { FlightScene } from './flightScene';

export type CamMode = 'chase' | 'onboard' | 'ground';
export const CAM_LABEL: Record<CamMode, string> = { chase: 'CHASE', onboard: 'ONBOARD', ground: 'GROUND TRACKING' };

const _p = new THREE.Vector3();
const _t = new THREE.Vector3();
const _up = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

export class FlightCameras {
  mode: CamMode = 'ground';
  yaw = 0.42;
  pitch = 0.1;
  dist = 60;
  yawT = 0.42;
  pitchT = 0.1;
  distT = 60;
  private fov = 55;
  private lag = new THREE.Vector3();
  /** Ground camera position in the pad frame. */
  readonly groundPos = new THREE.Vector3(70, -GROUND_DROP + 1.7, 250);
  private time = 0;
  private lastMode: CamMode | null = null;

  /** Sensible chase distance for a rocket of this size. */
  fit(length: number): void {
    this.distT = this.dist = THREE.MathUtils.clamp(length * 2.4, 16, 400);
    this.yawT = this.yaw = 0.42;
    this.pitchT = this.pitch = 0.1;
    this.lag.set(0, 0, 0);
  }

  cycle(groundAvailable: boolean): CamMode {
    const order: CamMode[] = groundAvailable ? ['chase', 'onboard', 'ground'] : ['chase', 'onboard'];
    this.mode = order[(order.indexOf(this.mode) + 1) % order.length];
    return this.mode;
  }

  /**
   * @param look mouse movement (pixels) since the last frame
   * @param wheel wheel steps since the last frame
   * @param shake 0..1 how hard the camera rattles
   * @param push felt acceleration along the rocket axis (g), for the follow lag
   */
  update(
    dt: number, fs: FlightScene, look: { x: number; y: number }, wheel: number, shake: number, push: number,
  ): void {
    const cam = fs.camera;
    this.time += dt;
    const len = Math.max(4, fs.rocketLength);
    let fov = 55;
    let shakeScale = 1;

    if (this.mode === 'chase') {
      this.yawT -= look.x * 0.0042;
      this.pitchT = THREE.MathUtils.clamp(this.pitchT + look.y * 0.0036, -1.45, 1.45);
      if (wheel) this.distT = THREE.MathUtils.clamp(this.distT * Math.pow(1.16, wheel), len * 0.55, 6000);
      const k = 1 - Math.exp(-12 * dt);
      this.yaw += (this.yawT - this.yaw) * k;
      this.pitch += (this.pitchT - this.pitch) * k;
      this.dist += (this.distT - this.dist) * (1 - Math.exp(-7 * dt));
      // the rocket pulls ahead of the camera when it accelerates
      fs.root.localToWorld(_t.set(0, 1, 0)).sub(fs.root.getWorldPosition(_p)).multiplyScalar(-Math.min(len * 0.12, push * len * 0.022));
      this.lag.lerp(_t, 1 - Math.exp(-2.5 * dt));
      const cp = Math.cos(this.pitch);
      cam.position.set(
        Math.sin(this.yaw) * cp * this.dist - this.lag.x,
        Math.sin(this.pitch) * this.dist - this.lag.y,
        Math.cos(this.yaw) * cp * this.dist - this.lag.z,
      );
      cam.up.set(0, 1, 0);
      cam.lookAt(0, 0, 0);
      fov = 55;
      shakeScale = THREE.MathUtils.clamp(this.dist / 80, 0.35, 2.5);
    } else if (this.mode === 'onboard') {
      // on the south side of the body, looking down the rocket; "up" = the side facing space
      // bolted to the side that faces space once the rocket has leaned over, looking back down
      // the body: the stage runs along the bottom of the picture with the Earth behind it
      const r = fs.mountR;
      fs.bodyPoint(-(r + 0.7), fs.mountY + 0.4, 0, _p);
      fs.bodyPoint(-(r + 3.2), fs.mountY - 12, 0, _t);
      _up.set(-1, 0, 0).transformDirection(fs.body.matrixWorld);
      cam.position.copy(_p);
      cam.up.copy(_up);
      cam.lookAt(_t);
      fov = 78;
      shakeScale = 0.25;
    } else {
      const site = fs.site!;
      site.group.localToWorld(_p.copy(this.groundPos));
      cam.position.copy(_p);
      _up.set(0, 1, 0).transformDirection(site.group.matrixWorld);
      cam.up.copy(_up);
      // aim a little above the middle so the plume has room below
      fs.root.getWorldPosition(_t);
      const d = _p.distanceTo(_t);
      cam.lookAt(_t);
      // telephoto: keep the rocket roughly the same size until the lens runs out
      fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan((len * 2.0) / d)), 0.7, 34);
      shakeScale = Math.max(0.08, fov / 55) * 0.6;
    }

    // a new camera starts with its own lens instead of zooming over from the last one
    if (this.lastMode !== this.mode) {
      this.lastMode = this.mode;
      this.fov = fov;
    }
    this.fov += (fov - this.fov) * (1 - Math.exp(-(this.mode === 'ground' ? 3 : 8) * dt));
    if (Math.abs(cam.fov - this.fov) > 0.005) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }

    if (shake > 0.001) {
      const t = this.time;
      const a = shake * 0.012 * shakeScale;
      const nx = Math.sin(t * 61.3) * 0.6 + Math.sin(t * 97.1 + 1.3) * 0.4;
      const ny = Math.sin(t * 71.9 + 0.7) * 0.6 + Math.sin(t * 113.3) * 0.4;
      const nz = Math.sin(t * 53.7 + 2.1);
      _e.set(nx * a, ny * a, nz * a * 0.5);
      cam.quaternion.multiply(_q.setFromEuler(_e));
      if (this.mode !== 'ground') {
        cam.position.x += ny * a * shakeScale * 6;
        cam.position.y += nx * a * shakeScale * 6;
      }
    }
  }

  /** Scripted shot (rollout / countdown): place the camera directly. */
  static place(cam: THREE.PerspectiveCamera, pos: THREE.Vector3, target: THREE.Vector3, fov: number, up?: THREE.Vector3): void {
    cam.position.copy(pos);
    cam.up.copy(up ?? _up.set(0, 1, 0));
    cam.lookAt(target);
    if (Math.abs(cam.fov - fov) > 0.005) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
  }
}
