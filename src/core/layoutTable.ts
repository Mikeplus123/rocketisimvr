/**
 * Layout tables: cockpit, cabin and lab stations are built from ONE data table each
 * (metres, relative to the seated eye point / player spot). `checkLayout` is what the tests run.
 */
export type V3 = [number, number, number];

export interface LayoutItem {
  id: string;
  /** Centre, metres, relative to the eye / player spot. */
  pos: V3;
  /** Euler XYZ (rad). The item's face / label normal is local +Z. */
  rot: V3;
  /** Full size (x, y, z) of the oriented box. */
  size: V3;
  kind: 'button' | 'switch' | 'lever' | 'guard' | 'stick' | 'screen' | 'window' | 'panel' | 'handle' | 'label' | 'rail' | 'prop';
  /** Hand must reach it. */
  interact?: boolean;
  label?: string;
  /** Label text height (m). */
  textH?: number;
  /** Excluded from the overlap test with these ids (e.g. a guard sits over its button). */
  over?: string[];
}

export const REACH_MIN = 0.3;
export const REACH_MAX = 0.75;
export const MARGIN = 0.01;
export const MIN_TEXT = 0.012;
export const MIN_FACING = 0.7;

function axes(rot: V3): [V3, V3, V3] {
  const [cx, cy, cz] = [Math.cos(rot[0]), Math.cos(rot[1]), Math.cos(rot[2])];
  const [sx, sy, sz] = [Math.sin(rot[0]), Math.sin(rot[1]), Math.sin(rot[2])];
  // three.js Euler XYZ rotation matrix columns
  return [
    [cy * cz, cx * sz + sx * sy * cz, sx * sz - cx * sy * cz],
    [-cy * sz, cx * cz - sx * sy * sz, sx * cz + cx * sy * sz],
    [sy, -sx * cy, cx * cy],
  ];
}

export function itemNormal(it: LayoutItem): V3 {
  return axes(it.rot)[2];
}

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Oriented-box overlap (separating axis test) with a margin between the boxes. */
export function overlaps(a: LayoutItem, b: LayoutItem, margin = MARGIN): boolean {
  const A = axes(a.rot);
  const B = axes(b.rot);
  const ha: V3 = [a.size[0] / 2 + margin / 2, a.size[1] / 2 + margin / 2, a.size[2] / 2 + margin / 2];
  const hb: V3 = [b.size[0] / 2 + margin / 2, b.size[1] / 2 + margin / 2, b.size[2] / 2 + margin / 2];
  const d: V3 = [b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]];
  const test: V3[] = [...A, ...B];
  for (const i of A) for (const j of B) {
    const c = cross(i, j);
    if (Math.hypot(c[0], c[1], c[2]) > 1e-6) test.push(c);
  }
  for (const ax of test) {
    const n = Math.hypot(ax[0], ax[1], ax[2]);
    const ra = ha[0] * Math.abs(dot(A[0], ax)) + ha[1] * Math.abs(dot(A[1], ax)) + ha[2] * Math.abs(dot(A[2], ax));
    const rb = hb[0] * Math.abs(dot(B[0], ax)) + hb[1] * Math.abs(dot(B[1], ax)) + hb[2] * Math.abs(dot(B[2], ax));
    if (Math.abs(dot(d, ax)) > ra + rb + 1e-9 * n) return false;
  }
  return true;
}

/** All problems of a table (empty = good). `eye` = the seated eye / shoulder reference point. */
export function checkLayout(items: LayoutItem[], eye: V3 = [0, 0, 0], reachMin = REACH_MIN, reachMax = REACH_MAX): string[] {
  const bad: string[] = [];
  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j];
      if (a.over?.includes(b.id) || b.over?.includes(a.id)) continue;
      if (overlaps(a, b)) bad.push(`${a.id} overlaps ${b.id}`);
    }
    const to: V3 = [eye[0] - a.pos[0], eye[1] - a.pos[1], eye[2] - a.pos[2]];
    const dist = Math.hypot(to[0], to[1], to[2]);
    if (a.interact && (dist < reachMin || dist > reachMax)) bad.push(`${a.id} out of reach (${dist.toFixed(3)} m)`);
    if (a.label !== undefined) {
      const facing = dot(itemNormal(a), [to[0] / dist, to[1] / dist, to[2] / dist]);
      if (facing <= MIN_FACING) bad.push(`${a.id} label faces away (dot ${facing.toFixed(2)})`);
      if ((a.textH ?? 0) < MIN_TEXT) bad.push(`${a.id} label text too small`);
    }
  }
  return bad;
}

/** A point given in an item's local frame (Euler XYZ, then its position), in the table's frame. */
export function itemPoint(it: Pick<LayoutItem, 'pos' | 'rot'>, local: V3): V3 {
  const [X, Y, Z] = axes(it.rot);
  return [
    it.pos[0] + X[0] * local[0] + Y[0] * local[1] + Z[0] * local[2],
    it.pos[1] + X[1] * local[0] + Y[1] * local[1] + Z[1] * local[2],
    it.pos[2] + X[2] * local[0] + Y[2] * local[1] + Z[2] * local[2],
  ];
}
