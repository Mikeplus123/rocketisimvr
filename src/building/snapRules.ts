/** Snap rules (pure): only close AND aligned; short magnetic align; pull 8 cm to detach. */
export const SNAP_DIST = 0.05;
export const SNAP_ANGLE = (25 * Math.PI) / 180;
export const DETACH_DIST = 0.08;
export const MAGNET_TIME = 0.15;

/** May the held part snap? `dist` in metres to the node, `angle` in rad between part axis and node axis. */
export function canSnap(dist: number, angle: number): boolean {
  return dist <= SNAP_DIST && Math.abs(angle) <= SNAP_ANGLE;
}

/** 0 at the edge of the snap zone, 1 on the node: drives the ramping haptics. */
export function snapStrength(dist: number): number {
  return Math.max(0, Math.min(1, 1 - dist / SNAP_DIST));
}

/** Blend 0..1 of the magnetic align after `t` seconds in the zone (smoothstep over 0.15 s). */
export function magnetBlend(t: number): number {
  const k = Math.max(0, Math.min(1, t / MAGNET_TIME));
  return k * k * (3 - 2 * k);
}

export function shouldDetach(pull: number): boolean {
  return pull >= DETACH_DIST;
}

/** Angle between a body's +Y axis (quaternion x y z w) and world +Y (or -Y when flipped). */
export function tiltAngle(q: { x: number; y: number; z: number; w: number }, flipped = false): number {
  const c = Math.max(-1, Math.min(1, 1 - 2 * (q.x * q.x + q.z * q.z)));
  return Math.acos(flipped ? -c : c);
}
