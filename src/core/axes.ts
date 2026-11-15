/**
 * The ONE axis convention: Y up, metres, rocket forward = +Y, everything else looks down -Z.
 * Every loaded model goes through `prepareModel` (pivot recentred, rotated to the convention,
 * scaled to its real size). No ad-hoc rotations anywhere else.
 */
import * as THREE from 'three';

export type Axis = '+x' | '-x' | '+y' | '-y' | '+z' | '-z';

export const WORLD_UP = new THREE.Vector3(0, 1, 0);
export const ROCKET_FORWARD = new THREE.Vector3(0, 1, 0);
export const VIEW_FORWARD = new THREE.Vector3(0, 0, -1);

export interface ModelConfig {
  /** Which model axis is "up". */
  upAxis: Axis;
  /** Which model axis is "forward" (may equal upAxis for rockets: then only up is aligned). */
  forwardAxis: Axis;
  /** Longest side in metres after scaling. */
  realSize: number;
}

/** Per-model config table (files live in public/models; see docs/ASSETS_TODO.md). */
export const MODELS: Record<string, ModelConfig & { file: string }> = {
  iss: { file: 'models/iss.glb', upAxis: '+y', forwardAxis: '-z', realSize: 109 },
  hubble: { file: 'models/hubble.glb', upAxis: '+y', forwardAxis: '+y', realSize: 13.2 },
  orion: { file: 'models/orion.glb', upAxis: '+y', forwardAxis: '+y', realSize: 7.9 },
  satellite: { file: 'models/landsat9.glb', upAxis: '+y', forwardAxis: '-z', realSize: 4.3 },
};

export function axisVector(a: Axis, out = new THREE.Vector3()): THREE.Vector3 {
  const s = a[0] === '-' ? -1 : 1;
  return out.set(a[1] === 'x' ? s : 0, a[1] === 'y' ? s : 0, a[1] === 'z' ? s : 0);
}

/** Rotation that takes the model's up to +Y and its forward to -Z (or +Y when forward = up). */
export function conventionQuaternion(upAxis: Axis, forwardAxis: Axis, out = new THREE.Quaternion()): THREE.Quaternion {
  const u = axisVector(upAxis);
  const f = axisVector(forwardAxis);
  if (Math.abs(u.dot(f)) > 0.99) return out.setFromUnitVectors(u, WORLD_UP);
  const r = new THREE.Vector3().crossVectors(f, u);
  // columns = where world X, Y, Z sit in the model; the inverse brings the model to the world
  const m = new THREE.Matrix4().makeBasis(r, u, f.clone().negate());
  return out.setFromRotationMatrix(m).invert();
}

/** Wraps a loaded scene: pivot at the bounding-box centre, convention axes, longest side = realSize. */
export function prepareModel(src: { scene: THREE.Object3D } | THREE.Object3D, cfg: ModelConfig): THREE.Group {
  const root = src instanceof THREE.Object3D ? src : src.scene;
  const turn = new THREE.Group();
  turn.add(root);
  turn.quaternion.copy(conventionQuaternion(cfg.upAxis, cfg.forwardAxis));
  const out = new THREE.Group();
  out.add(turn);
  out.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(out);
  const size = box.getSize(new THREE.Vector3());
  const c = box.getCenter(new THREE.Vector3());
  const k = cfg.realSize / Math.max(1e-9, size.x, size.y, size.z);
  turn.scale.setScalar(k);
  turn.position.copy(c).multiplyScalar(-k);
  return out;
}
