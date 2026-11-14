/**
 * THE WALK TO THE CAPSULE. The player does everything: follow the glowing floor
 * arrows to the tower, step into the elevator cage and press UP, cross the crew
 * access arm, pull the hatch handle, grab the seat handle to sit.
 * Lives in the pad frame (X east, Y up, Z south). Desktop: WASD + mouse, E or click.
 * VR: the player rig is parented to the pad and walks with the usual locomotion
 * (this class is its WalkWorld); buttons and handles are pressed / grabbed by hand.
 */
import * as THREE from 'three';
import { audio } from '../core/audio';
import type { Input } from '../core/input';
import { storyAudio, type Surface } from '../core/storyAudio';
import type { WalkWorld } from '../player/controller';
import type { Hand } from '../xr/hands';
import { GROUND_DROP } from './frame';
import { LIFT, TOWER, type PadSite } from './padSite';

type Rect = [number, number, number, number];
const inRect = (r: Rect, x: number, z: number) => x >= r[0] && x <= r[1] && z >= r[2] && z <= r[3];

export interface BoardingHost {
  prompt(text: string): void;
  ruiz(text: string): void;
  self(text: string): void;
  /** Wind level 0..1 (0 = inside, sound off). */
  ambience(wind: number): void;
  hands(): Hand[];
}

const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _e = new THREE.Euler();
const _m = new THREE.Matrix4();
const START_X = TOWER.x + 44;

export class Boarding implements WalkWorld {
  /** Feet position in the pad frame. */
  readonly pos = new THREE.Vector3();
  yaw = Math.PI / 2;
  pitch = 0.1;
  level: 'ground' | 'ride' | 'top' = 'ground';
  /** The player has entered the hatch: no more input. */
  frozen = false;
  private rideT = 0;
  private rideDur: number;
  private stepAcc = 0;
  private eyeY: number;
  private wind = -1;
  private car: Rect;
  private base: Rect;
  private deck: Rect;
  private arm: Rect;
  private hatchOpen = false;
  private t = 0;
  private guide = new THREE.Group();
  private arrows: THREE.InstancedMesh;
  private marker: THREE.Mesh;
  private upButton: THREE.Mesh;
  private handle: THREE.Mesh;
  private result: 'walking' | 'enter' = 'walking';

  constructor(private site: PadSite, private host: BoardingHost) {
    const T = TOWER;
    const G = -GROUND_DROP;
    this.car = [LIFT.x - 0.8, LIFT.x + 0.8, LIFT.z - 0.8, LIFT.z + 0.8];
    this.base = [T.x - 4.4, START_X + 2, T.z - 4.4, T.z + 4.4];
    this.deck = [T.x - 2.7, T.x + 2.7, T.z - 2.7, T.z + 2.7];
    this.arm = [-0.62, 0.62, T.face - 0.3, T.face + site.crewReach - 0.35];
    this.pos.set(START_X, G + 0.05, T.z + 1.5);
    this.eyeY = this.pos.y;
    this.rideDur = THREE.MathUtils.clamp((site.crewY - site.liftBaseY) / 6, 5, 9);
    site.elevator.position.y = site.liftBaseY;
    this.setWind(0.4);

    // ---- the way: floor arrows, guide lights on both sides, a pulsing marker at the next step
    const z = T.z + 1.5;
    const n = 15;
    const chevron = new THREE.Shape();
    chevron.moveTo(-0.5, 0);
    chevron.lineTo(0.1, 0.45);
    chevron.lineTo(0.5, 0.45);
    chevron.lineTo(-0.1, 0);
    chevron.lineTo(0.5, -0.45);
    chevron.lineTo(0.1, -0.45);
    this.arrows = new THREE.InstancedMesh(new THREE.ShapeGeometry(chevron).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ toneMapped: false }), n);
    this.arrows.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    for (let i = 0; i < n; i++) this.arrows.setMatrixAt(i, _m.makeTranslation(START_X - 2.5 - i * 2.5, G + 0.08, z));
    const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 8).translate(0, 0.25, 0), new THREE.MeshBasicMaterial({ color: 0x7fdcff, toneMapped: false }), 14);
    for (let i = 0; i < 7; i++) for (const s of [-1, 1]) posts.setMatrixAt(i * 2 + (s > 0 ? 1 : 0), _m.makeTranslation(START_X - 1 - i * 6, G + 0.05, z + s * 1.9));
    this.marker = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.05, 6, 28).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x58e08a, toneMapped: false }));
    this.upButton = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.05), new THREE.MeshBasicMaterial({ color: 0x2ecc71, toneMapped: false }));
    this.handle = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.26, 3, 8).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xf2b705, toneMapped: false }));
    this.guide.add(this.arrows, posts, this.marker, this.upButton, this.handle);
    this.guide.traverse((o) => (o.frustumCulled = false));
    site.group.add(this.guide);
  }

  dispose(): void {
    this.guide.removeFromParent();
    this.guide.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
  }

  private setWind(w: number): void {
    if (Math.abs(w - this.wind) < 0.04) return;
    this.wind = w;
    this.host.ambience(w);
  }

  private walkable(x: number, z: number): boolean {
    if (this.level === 'ground') return inRect(this.base, x, z);
    if (this.level === 'ride') return inRect(this.car, x, z);
    return inRect(this.car, x, z) || inRect(this.deck, x, z) || inRect(this.arm, x, z);
  }

  private floor(x: number, z: number): number {
    const site = this.site;
    if (this.level === 'ground') return x > TOWER.x + 4.75 ? -GROUND_DROP + 0.05 : site.liftBaseY;
    if (this.level === 'ride') return site.elevator.position.y;
    void z;
    return site.crewY;
  }

  /** Is a hand pressing / grabbing the point (pad frame)? Touch in VR, centre dot + click or E on desktop. */
  private used(point: THREE.Vector3, r: number): Hand | null {
    for (const h of this.host.hands()) {
      if (!h.connected) continue;
      const o = this.site.group.worldToLocal(_p.copy(h.xr ? h.pos : h.origin));
      if (h.xr) {
        if (o.distanceTo(point) < r + 0.06 && (h.pressDown || h.grabDown)) return h;
        const ro = this.site.group.worldToLocal(_p.copy(h.origin));
        _d.copy(h.dir).transformDirection(_m.copy(this.site.group.matrixWorld).invert());
        const v = point.clone().sub(ro);
        const t = v.dot(_d);
        if (t > 0 && t < 3 && v.addScaledVector(_d, -t).length() < r) {
          h.laser = t;
          if (h.pressDown) return h;
        }
      } else if (o.distanceTo(point) < 2.6 && (h.pressDown || h.grabDown)) return h;
    }
    return null;
  }

  /** @returns 'enter' on the frame the player sits down in the capsule */
  update(dt: number, controls: boolean, input: Input, look: { x: number; y: number }, vr: boolean): 'walking' | 'enter' {
    const site = this.site;
    this.t += dt;
    let moved = 0;
    if (!vr) {
      this.yaw -= look.x * 0.0022;
      this.pitch = THREE.MathUtils.clamp(this.pitch - look.y * 0.0022, -1.35, 1.35);
      if (controls && !this.frozen && dt > 0) {
        const m = input.moveAxis();
        const len = Math.hypot(m.x, m.y);
        if (len > 0) {
          const sp = ((input.isDown('sprint') ? 4.5 : 2.8) * dt) / len;
          const p = { x: this.pos.x + (-Math.sin(this.yaw) * m.y + Math.cos(this.yaw) * m.x) * sp, z: this.pos.z + (-Math.cos(this.yaw) * m.y - Math.sin(this.yaw) * m.x) * sp };
          const x0 = this.pos.x, z0 = this.pos.z;
          this.constrain(p);
          this.pos.x = p.x;
          this.pos.z = p.z;
          moved = Math.hypot(p.x - x0, p.z - z0);
        }
      }
    }
    const inCar = inRect(this.car, this.pos.x, this.pos.z);
    let prompt = '';
    const live = controls && !this.frozen;
    const fl = this.floor(this.pos.x, this.pos.z);
    // ---- step 1: the elevator
    this.upButton.position.set(LIFT.x - 0.78, site.elevator.position.y + 1.25, LIFT.z);
    this.upButton.rotation.y = Math.PI / 2;
    this.upButton.visible = this.level !== 'top';
    (this.upButton.material as THREE.MeshBasicMaterial).color.setHex(this.level === 'ride' ? 0xffb347 : 0x2ecc71);
    if (this.level === 'ground') {
      this.marker.position.set(LIFT.x, site.liftBaseY + 0.06, LIFT.z);
      if (inCar) {
        prompt = vr ? 'Press the green UP button' : 'Elevator - press the green UP button (click or E)';
        const h = live ? this.used(this.upButton.position, 0.16) : null;
        if (h || (live && !vr && input.wasPressed('interact'))) {
          this.level = 'ride';
          this.rideT = 0;
          storyAudio.lever(true);
          audio.click();
          h?.thump();
        }
      }
    } else if (this.level === 'ride') {
      this.rideT += dt;
      const k = Math.min(1, this.rideT / this.rideDur);
      const e = k * k * (3 - 2 * k);
      site.elevator.position.y = site.liftBaseY + (site.crewY - site.liftBaseY) * e;
      storyAudio.setMotor(k < 1 ? 0.8 : 0);
      this.setWind(0.4 + 0.5 * e);
      if (k >= 1) {
        this.level = 'top';
        audio.liftStop();
        audio.callout('good');
      }
    } else {
      // ---- step 2: across the arm, hatch handle, seat handle
      const end = this.arm[3];
      const onArm = this.pos.z > TOWER.face + 0.6;
      this.setWind(onArm ? 1 : 0.9);
      this.marker.position.set(0, site.crewY + 0.06, end - 0.6);
      this.handle.position.set(this.hatchOpen ? 0 : 0.35, site.crewY + (this.hatchOpen ? 0.95 : 1.15), end + 0.25);
      (this.handle.material as THREE.MeshBasicMaterial).color.setHex(this.hatchOpen ? 0x4fc3f7 : 0xf2b705);
      if (this.pos.z > end - 1.6) {
        prompt = this.hatchOpen ? (vr ? 'Grab the blue seat handle to sit' : 'Grab the seat handle to sit (click or E)') : vr ? 'Pull the yellow hatch handle' : 'Pull the hatch handle (click or E)';
        const h = live ? this.used(this.handle.position, 0.2) : null;
        if (h || (live && !vr && input.wasPressed('interact'))) {
          h?.thump();
          if (!this.hatchOpen) {
            this.hatchOpen = true;
            audio.release(0.8);
            audio.clunk(0.6);
          } else {
            this.frozen = true;
            this.result = 'enter';
          }
        }
      }
    }
    this.handle.visible = this.level === 'top';
    this.marker.scale.setScalar(1 + 0.12 * Math.sin(this.t * 5));
    this.marker.visible = this.level !== 'ride';
    // running light along the arrows
    const col = new THREE.Color();
    for (let i = 0; i < this.arrows.count; i++) {
      const k = 0.35 + 0.65 * Math.max(0, Math.sin(this.t * 4 - i * 0.7));
      this.arrows.setColorAt(i, col.setRGB(0.2 * k, 1.0 * k, 0.55 * k));
    }
    this.arrows.instanceColor!.needsUpdate = true;
    this.arrows.visible = this.level === 'ground';

    this.pos.y = fl;
    this.eyeY += (fl - this.eyeY) * Math.min(1, dt * (this.level === 'ride' ? 60 : 9));
    this.host.prompt(this.frozen ? '' : prompt);
    for (const h of this.host.hands()) if (h.xr) h.label = this.frozen ? '' : prompt;
    this.stepAcc += moved;
    if (this.stepAcc > 0.72) {
      this.stepAcc = 0;
      storyAudio.footstep(this.level === 'ground' && this.pos.x > TOWER.x + 4.75 ? 'concrete' : 'metal');
    }
    return this.result;
  }

  /** VR: the head (pad frame) is the walker. */
  syncHead(x: number, z: number): void {
    const d = Math.hypot(x - this.pos.x, z - this.pos.z);
    this.stepAcc += d;
    this.pos.x = x;
    this.pos.z = z;
  }

  /** Desktop: the camera (a child of the rig, which sits in the pad frame) at the walker's eyes. */
  place(cam: THREE.PerspectiveCamera): void {
    cam.position.set(this.pos.x, this.eyeY + 1.66, this.pos.z);
    cam.quaternion.setFromEuler(_e.set(this.pitch, this.yaw, 0, 'YXZ'));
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
    } else {
      this.level = 'top';
      this.site.elevator.position.y = this.site.crewY;
      storyAudio.setMotor(0);
      this.pos.set(0, this.site.crewY, this.arm[3] - 0.5);
      this.yaw = Math.PI;
      this.pitch = 0;
    }
  }

  // ---------------------------------------------------------------- WalkWorld
  groundAt(x: number, z: number): number {
    return this.floor(x, z);
  }

  /** Keeps a point on the walkable decks (slides along the edges). */
  constrain(p: { x: number; z: number }): void {
    if (this.frozen) {
      p.x = this.pos.x;
      p.z = this.pos.z;
      return;
    }
    if (this.walkable(p.x, p.z)) return;
    if (this.walkable(p.x, this.pos.z)) p.z = this.pos.z;
    else if (this.walkable(this.pos.x, p.z)) p.x = this.pos.x;
    else {
      p.x = this.pos.x;
      p.z = this.pos.z;
    }
  }

  rideDy(): number {
    return 0;
  }

  onPlatform(): boolean {
    return false;
  }

  surfaceAt(): Surface {
    return 'concrete';
  }
}
