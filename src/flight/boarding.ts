/**
 * Boarding (story): the player walks from the tower base into the elevator,
 * rides it to the crew level, crosses the crew access arm high above the pad
 * and enters the capsule. A small first-person walker that lives in the pad
 * frame of the flight scene (the walkable area is a handful of rectangles).
 */
import * as THREE from 'three';
import { audio } from '../core/audio';
import type { Input } from '../core/input';
import { storyAudio } from '../core/storyAudio';
import { GROUND_DROP } from './frame';
import { LIFT, TOWER, type PadSite } from './padSite';

type Rect = [number, number, number, number]; // x0, x1, z0, z1
const inRect = (r: Rect, x: number, z: number): boolean => x >= r[0] && x <= r[1] && z >= r[2] && z <= r[3];

export interface BoardingHost {
  prompt(text: string): void;
  ruiz(text: string): void;
  self(text: string): void;
  /** Wind level 0..1 (0 = inside, sound off). */
  ambience(wind: number): void;
}

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e = new THREE.Euler();

export class Boarding {
  /** Feet position in the pad frame. */
  readonly pos = new THREE.Vector3();
  yaw = Math.PI / 2;
  pitch = 0.16;
  level: 'ground' | 'ride' | 'top' = 'ground';
  /** The player has entered the hatch: no more input. */
  frozen = false;
  private rideT = 0;
  private rideDur: number;
  private stepAcc = 0;
  private bob = 0;
  private eyeY: number;
  private said = new Set<string>();
  private wind = -1;
  private car: Rect;
  private base: Rect;
  private deck: Rect;
  private arm: Rect;

  constructor(private site: PadSite, private host: BoardingHost) {
    const T = TOWER;
    this.car = [LIFT.x - 0.8, LIFT.x + 0.8, LIFT.z - 0.8, LIFT.z + 0.8];
    this.base = [T.x - 4.4, T.x + 12, T.z - 4.4, T.z + 4.4];
    this.deck = [T.x - 2.7, T.x + 2.7, T.z - 2.7, T.z + 2.7];
    this.arm = [-0.62, 0.62, T.face - 0.3, T.face + site.crewReach - 0.35];
    this.pos.set(T.x + 10.5, -GROUND_DROP + 0.05, T.z + 1.5);
    this.eyeY = this.pos.y;
    this.rideDur = THREE.MathUtils.clamp((site.crewY - site.liftBaseY) / 6, 5, 9);
    site.elevator.position.y = site.liftBaseY;
    this.setWind(0.4);
  }

  private setWind(w: number): void {
    if (Math.abs(w - this.wind) < 0.04) return;
    this.wind = w;
    this.host.ambience(w);
  }

  private once(key: string, fn: () => void): void {
    if (this.said.has(key)) return;
    this.said.add(key);
    fn();
  }

  private walkable(x: number, z: number): boolean {
    if (this.level === 'ground') return inRect(this.base, x, z);
    if (this.level === 'ride') return inRect(this.car, x, z);
    return inRect(this.car, x, z) || inRect(this.deck, x, z) || inRect(this.arm, x, z);
  }

  /** @returns 'enter' on the frame the player climbs through the hatch */
  update(dt: number, controls: boolean, input: Input, look: { x: number; y: number }): 'walking' | 'enter' {
    const site = this.site;
    const G = -GROUND_DROP;
    this.yaw -= look.x * 0.0022;
    this.pitch = THREE.MathUtils.clamp(this.pitch - look.y * 0.0022, -1.35, 1.35);
    let moved = 0;
    if (controls && !this.frozen && dt > 0) {
      const m = input.moveAxis();
      const len = Math.hypot(m.x, m.y);
      if (len > 0) {
        const sp = ((input.isDown('sprint') ? 4.0 : 2.5) * dt) / len;
        const dx = (-Math.sin(this.yaw) * m.y + Math.cos(this.yaw) * m.x) * sp;
        const dz = (-Math.cos(this.yaw) * m.y - Math.sin(this.yaw) * m.x) * sp;
        const x0 = this.pos.x;
        const z0 = this.pos.z;
        if (this.walkable(x0 + dx, z0 + dz)) this.pos.set(x0 + dx, this.pos.y, z0 + dz);
        else if (this.walkable(x0 + dx, z0)) this.pos.x += dx;
        else if (this.walkable(x0, z0 + dz)) this.pos.z += dz;
        moved = Math.hypot(this.pos.x - x0, this.pos.z - z0);
      }
    }
    const inCar = inRect(this.car, this.pos.x, this.pos.z);
    const onApron = this.pos.x > TOWER.x + 4.75;
    let floor: number;
    let prompt = '';
    let result: 'walking' | 'enter' = 'walking';
    const use = controls && !this.frozen && input.wasPressed('interact');
    if (this.level === 'ground') {
      floor = onApron ? G + 0.05 : site.liftBaseY;
      if (inCar) {
        prompt = 'Elevator - up  [E]';
        if (use) {
          this.level = 'ride';
          this.rideT = 0;
          storyAudio.lever(true);
        }
      }
    } else if (this.level === 'ride') {
      this.rideT += dt;
      const k = Math.min(1, this.rideT / this.rideDur);
      const e = k * k * (3 - 2 * k);
      site.elevator.position.y = site.liftBaseY + (site.crewY - site.liftBaseY) * e;
      floor = site.elevator.position.y;
      storyAudio.setMotor(k < 1 ? 0.8 : 0);
      this.setWind(0.4 + 0.5 * e);
      if (k >= 1) {
        this.level = 'top';
        audio.liftStop();
        this.once('top', () => this.host.ruiz('Top level. The access arm is straight ahead, the hatch is open. Go.'));
      }
    } else {
      floor = site.crewY;
      const onArm = this.pos.z > TOWER.face + 0.6;
      this.setWind(onArm ? 1 : 0.9);
      if (onArm) this.once('arm', () => this.host.self('Do not look down. Just walk.'));
      if (this.pos.z > this.arm[3] - 1.4) {
        prompt = 'Enter the capsule  [E]';
        if (use) {
          this.frozen = true;
          result = 'enter';
        }
      }
    }
    this.pos.y = floor;
    this.eyeY += (floor - this.eyeY) * Math.min(1, dt * (this.level === 'ride' ? 60 : 9));
    this.host.prompt(this.frozen ? '' : prompt);
    this.stepAcc += moved;
    this.bob += moved;
    if (this.stepAcc > 0.72) {
      this.stepAcc = 0;
      storyAudio.footstep(this.level === 'ground' && onApron ? 'concrete' : 'metal');
    }
    return result;
  }

  /** Places the flight camera at the walker's eyes (call after the scene update). */
  place(cam: THREE.PerspectiveCamera): void {
    const g = this.site.group;
    g.localToWorld(_p.set(this.pos.x, this.eyeY + 1.66 + Math.sin(this.bob * 4.4) * 0.025, this.pos.z));
    cam.position.copy(_p);
    g.getWorldQuaternion(_q);
    cam.quaternion.copy(_q).multiply(_q2.setFromEuler(_e.set(this.pitch, this.yaw, 0, 'YXZ')));
    if (cam.fov !== 70 || cam.near !== 0.1) {
      cam.fov = 70;
      cam.near = 0.1;
      cam.updateProjectionMatrix();
    }
  }

  /** Debug / tests: jump to a step of the walk. */
  debug(where: 'lift' | 'hatch'): void {
    if (where === 'lift') {
      this.pos.set(LIFT.x, this.site.liftBaseY, LIFT.z);
      this.level = 'ride';
      this.rideT = 0;
    } else {
      this.level = 'top';
      this.site.elevator.position.y = this.site.crewY;
      storyAudio.setMotor(0);
      this.pos.set(0, this.site.crewY, this.arm[3] - 0.5);
      this.yaw = Math.PI;
      this.pitch = 0;
    }
  }
}
