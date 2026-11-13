/** Simple 2D box / circle colliders for the first-person controller. */

export interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Only blocks while the player's feet are below this height. */
  maxY?: number;
  /** Upper floors: only blocks while the player's feet are at or above this height. */
  minY?: number;
}

export interface CircleCollider {
  x: number;
  z: number;
  r: number;
}

export function boxAt(x: number, z: number, w: number, d: number, maxY?: number): BoxCollider {
  return { minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, maxY };
}

/** Pushes a circle (the player) out of a box. Mutates and returns `p`. */
export function resolveBox(p: { x: number; z: number }, radius: number, b: BoxCollider): boolean {
  const cx = Math.max(b.minX, Math.min(p.x, b.maxX));
  const cz = Math.max(b.minZ, Math.min(p.z, b.maxZ));
  const dx = p.x - cx;
  const dz = p.z - cz;
  const d2 = dx * dx + dz * dz;
  if (d2 >= radius * radius) return false;
  if (d2 > 1e-8) {
    const d = Math.sqrt(d2);
    p.x = cx + (dx / d) * radius;
    p.z = cz + (dz / d) * radius;
  } else {
    // centre is inside the box: push out through the nearest face
    const l = p.x - b.minX;
    const r = b.maxX - p.x;
    const n = p.z - b.minZ;
    const f = b.maxZ - p.z;
    const m = Math.min(l, r, n, f);
    if (m === l) p.x = b.minX - radius;
    else if (m === r) p.x = b.maxX + radius;
    else if (m === n) p.z = b.minZ - radius;
    else p.z = b.maxZ + radius;
  }
  return true;
}

export function resolveCircle(p: { x: number; z: number }, radius: number, c: CircleCollider): boolean {
  const dx = p.x - c.x;
  const dz = p.z - c.z;
  const min = radius + c.r;
  const d2 = dx * dx + dz * dz;
  if (d2 >= min * min) return false;
  const d = Math.sqrt(d2) || 0.0001;
  p.x = c.x + (dx / d) * min;
  p.z = c.z + (dz / d) * min;
  return true;
}
