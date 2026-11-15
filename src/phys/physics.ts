/** Rapier world wrapper: fixed 60 Hz step, simple colliders, body <-> Object3D sync. */
import RAPIER from '@dimforge/rapier3d-compat';
import type * as THREE from 'three';

export { RAPIER };
export type Body = RAPIER.RigidBody;
export const FIXED_DT = 1 / 60;

let ready = false;
/** Must resolve before any PhysWorld is made (main.ts awaits it). */
export async function initPhysics(): Promise<void> {
  if (ready) return;
  await RAPIER.init();
  ready = true;
}
export const physicsReady = (): boolean => ready;

export interface BodyOpts {
  density?: number;
  friction?: number;
  restitution?: number;
  linDamp?: number;
  angDamp?: number;
}

export class PhysWorld {
  readonly world: RAPIER.World;
  private acc = 0;

  constructor(gravityY = -9.81) {
    this.world = new RAPIER.World({ x: 0, y: gravityY, z: 0 });
    this.world.timestep = FIXED_DT;
  }

  /** Advance by real time; returns the number of fixed steps taken. */
  step(dt: number): number {
    this.acc += Math.min(dt, 0.1);
    let n = 0;
    while (this.acc >= FIXED_DT) {
      this.world.step();
      this.acc -= FIXED_DT;
      n++;
    }
    return n;
  }

  fixedBox(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, friction = 0.8): RAPIER.Collider {
    return this.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(cx, cy, cz).setFriction(friction));
  }

  fixedCylinder(cx: number, cy: number, cz: number, halfH: number, r: number, friction = 0.8): RAPIER.Collider {
    return this.world.createCollider(RAPIER.ColliderDesc.cylinder(halfH, r).setTranslation(cx, cy, cz).setFriction(friction));
  }

  private body(p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number; w: number }, o: BodyOpts): Body {
    return this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }).setCcdEnabled(true).setLinearDamping(o.linDamp ?? 0.05).setAngularDamping(o.angDamp ?? 0.4),
    );
  }

  private finish(desc: RAPIER.ColliderDesc, b: Body, o: BodyOpts): Body {
    this.world.createCollider(desc.setDensity(o.density ?? 400).setFriction(o.friction ?? 0.7).setRestitution(o.restitution ?? 0.15), b);
    return b;
  }

  dynamicCylinder(p: THREE.Vector3, q: THREE.Quaternion, halfH: number, r: number, o: BodyOpts = {}): Body {
    return this.finish(RAPIER.ColliderDesc.cylinder(halfH, r), this.body(p, q, o), o);
  }

  dynamicBox(p: THREE.Vector3, q: THREE.Quaternion, hx: number, hy: number, hz: number, o: BodyOpts = {}): Body {
    return this.finish(RAPIER.ColliderDesc.cuboid(hx, hy, hz), this.body(p, q, o), o);
  }

  dynamicBall(p: THREE.Vector3, q: THREE.Quaternion, r: number, o: BodyOpts = {}): Body {
    return this.finish(RAPIER.ColliderDesc.ball(r), this.body(p, q, o), o);
  }

  /** Kinematic body (moved by code, pushes dynamic bodies): the rocket assembly on its turntable. */
  kinematic(): Body {
    return this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
  }

  remove(b: Body): void {
    this.world.removeRigidBody(b);
  }

  /** Copy a body's pose onto an object (world space = parent space). */
  static sync(b: Body, obj: THREE.Object3D): void {
    const t = b.translation();
    const r = b.rotation();
    obj.position.set(t.x, t.y, t.z);
    obj.quaternion.set(r.x, r.y, r.z, r.w);
  }

  static speed(b: Body): number {
    const v = b.linvel();
    return Math.hypot(v.x, v.y, v.z);
  }

  free(): void {
    this.world.free();
  }
}
