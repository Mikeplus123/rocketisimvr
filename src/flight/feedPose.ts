/**
 * Camera-monitor shots (pure): where a feed camera sits and what it looks at, from the rocket's pose.
 * Every shot looks AT the rocket (the target is always a point on the rocket's axis), so the
 * monitor can never show random surroundings. Feed cameras are never parented to the player rig.
 *
 * Body frame: +Y = along the rocket (nose up), -X = the side that faces space after the pitch-over.
 */
import * as THREE from 'three';

export const FEED_FOV = 50;

export type FeedShot = 'PAD' | 'CHASE' | 'TAIL' | 'SEPARATION' | 'ENGINE';

export interface RocketPose {
  /** World matrix of the rocket body group. */
  body: THREE.Matrix4;
  /** Lowest / highest point along the body Y axis (m). */
  minY: number;
  maxY: number;
  /** Widest radius (m). */
  radius: number;
  /** Height of the lowest separator (m), null = none. */
  sepY?: number | null;
  /** Top of the capsule (m), where the tail camera is mounted; default maxY. */
  mountY?: number;
}

export interface FeedPose {
  pos: THREE.Vector3;
  target: THREE.Vector3;
  up: THREE.Vector3;
}

const _d = new THREE.Vector3();
const _u = new THREE.Vector3();

/** Body-local point -> world. */
const bodyPoint = (r: RocketPose, x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 => out.set(x, y, z).applyMatrix4(r.body);
/** Body-local direction -> world (unit). */
const bodyDir = (r: RocketPose, x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 => out.set(x, y, z).transformDirection(r.body);

/**
 * Pose of a feed camera for one shot.
 * @param padCam world position of the fixed pad-tower camera (PAD shot only)
 */
export function feedPose(shot: FeedShot, r: RocketPose, padCam: THREE.Vector3 | null = null, out?: FeedPose): FeedPose {
  const o = out ?? { pos: new THREE.Vector3(), target: new THREE.Vector3(), up: new THREE.Vector3() };
  const len = Math.max(1, r.maxY - r.minY);
  const mid = (r.minY + r.maxY) / 2;
  const R = Math.max(0.3, r.radius);
  const clampY = (y: number): number => Math.min(r.maxY, Math.max(r.minY, y));
  switch (shot) {
    case 'PAD':
      // fixed on the tower, framing the whole rocket
      if (padCam) o.pos.copy(padCam);
      else bodyPoint(r, -(R + 40), r.minY + 2.5, 46, o.pos);
      bodyPoint(r, 0, mid, 0, o.target);
      break;
    case 'CHASE': {
      // behind and below, far enough that the whole rocket fits in 50 deg
      const D = Math.max(25, len * 1.5);
      bodyPoint(r, -D * 0.55, mid - D * 0.6, D * 0.55, o.pos);
      bodyPoint(r, 0, mid, 0, o.target);
      break;
    }
    case 'TAIL': {
      // on the side of the upper stage, looking down the body toward the engines
      const top = r.mountY ?? r.maxY;
      bodyPoint(r, -(R + 0.6), clampY(top - 0.5), 0.3, o.pos);
      bodyPoint(r, 0, r.minY + len * 0.15, 0, o.target);
      break;
    }
    case 'SEPARATION': {
      // watches the separation plane from above and to the side
      const y = clampY(r.sepY ?? r.minY + len * 0.35);
      bodyPoint(r, -(R + 1.2), y + 3.8, 0.8, o.pos);
      bodyPoint(r, 0, clampY(y - 1), 0, o.target);
      break;
    }
    case 'ENGINE':
      bodyPoint(r, -(R + 2.4), r.minY + 3.4, 1.7, o.pos);
      bodyPoint(r, 0, r.minY + 0.3, 0, o.target);
      break;
  }
  // up = the space side of the rocket, unless that is (nearly) along the view
  _d.subVectors(o.target, o.pos).normalize();
  bodyDir(r, -1, 0, 0, _u);
  if (Math.abs(_u.dot(_d)) > 0.95) bodyDir(r, 0, 1, 0, _u);
  if (Math.abs(_u.dot(_d)) > 0.95) bodyDir(r, 0, 0, 1, _u);
  o.up.copy(_u);
  return o;
}

/** Puts a feed camera on a pose: position, up, lookAt(rocket), fixed FOV 50, aspect = the target's. */
export function applyFeedPose(cam: THREE.PerspectiveCamera, p: FeedPose, aspect: number, far = cam.far): void {
  cam.position.copy(p.pos);
  cam.up.copy(p.up);
  cam.lookAt(p.target);
  if (cam.fov !== FEED_FOV || cam.aspect !== aspect || cam.far !== far) {
    cam.fov = FEED_FOV;
    cam.aspect = aspect;
    cam.far = far;
    cam.updateProjectionMatrix();
  }
  cam.updateMatrixWorld(true);
}
