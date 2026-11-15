/**
 * Zero-g cabin + spacewalk layout: ONE table. Metres, cabin frame = cockpit frame
 * (origin = the seated eye point, -Z = nose, +Y = seat up). The aft bulkhead is at z = AFT.
 * Rails: `size` = (thickness, thickness, length) along the item's local Z.
 */
import type { LayoutItem, V3 } from '../core/layoutTable';
import type { Box } from './floatBody';
import { cupolaFrame } from '../flight2/hull';

export const AFT = 1.0;
/** Hatch in the aft bulkhead (centre x, y and radius). */
export const HATCH = { x: -0.42, y: 0.22, r: 0.36 };
/** Where the body (head) may float inside. */
export const CABIN_BOX: Box = { min: [-0.7, -0.75, -0.35], max: [0.7, 0.5, 0.78] };
/** Outside: behind the aft deck, inside the tether's reach. */
export const EVA_BOX: Box = { min: [-14, -14, AFT + 0.45], max: [14, 14, AFT + 15] };
export const TETHER_ANCHOR: V3 = [HATCH.x + 0.5, HATCH.y, AFT + 0.12];

const CUP = cupolaFrame();

const rail = (id: string, pos: V3, rot: V3, len: number): LayoutItem => ({ id, kind: 'rail', pos, rot, size: [0.03, 0.03, len] });

export const CABIN_LAYOUT: LayoutItem[] = [
  // ---- inside: handrails along the walls (grab and pull)
  rail('rail_left', [-0.98, 0.1, 0.25], [0, 0, 0], 0.9),
  rail('rail_right', [0.98, 0.1, 0.25], [0, 0, 0], 0.9),
  rail('rail_top', [0.25, 0.86, 0.3], [0, 0, 0], 0.8),
  rail('rail_aft', [0.35, 0.3, AFT - 0.06], [0, Math.PI / 2, 0], 0.6),
  // ---- cupola window in the floor: Earth below
  { id: 'cupola', kind: 'window', pos: [CUP.pos.x, CUP.pos.y, CUP.pos.z], rot: [0, 0, 0], size: [0.3, 0.3, 0.3] },
  // ---- airlock: suit on the wall, depressurise lever, hatch handle
  { id: 'suit', kind: 'prop', pos: [-0.95, -0.25, 0.72], rot: [0, Math.PI / 2, 0], size: [0.34, 0.5, 0.2], label: 'SUIT', textH: 0.02 },
  { id: 'depress', kind: 'lever', pos: [0.12, 0.42, AFT - 0.04], rot: [0, Math.PI, 0], size: [0.06, 0.16, 0.06], interact: true, label: 'DEPRESS', textH: 0.02 },
  { id: 'hatch', kind: 'handle', pos: [HATCH.x, HATCH.y, AFT - 0.05], rot: [0, Math.PI, 0], size: [0.72, 0.72, 0.05], interact: true, label: 'HATCH', textH: 0.02 },
  // ---- outside (aft deck): handrails round the hatch and out to the work panel
  rail('ext_a', [HATCH.x, HATCH.y + 0.52, AFT + 0.16], [0, Math.PI / 2, 0], 0.7),
  rail('ext_b', [HATCH.x + 0.6, HATCH.y - 0.1, AFT + 0.16], [Math.PI / 2, 0, 0], 0.7),
  rail('ext_c', [0.55, -0.45, AFT + 0.16], [0, Math.PI / 2, 0], 0.8),
  rail('ext_d', [0.5, 0.78, AFT + 0.16], [0, Math.PI / 2, 0], 0.6),
  // work panel with the bolt
  { id: 'panel', kind: 'panel', pos: [0.62, 0.2, AFT + 0.09], rot: [0, 0, 0], size: [0.4, 0.4, 0.04], label: 'PANEL 7', textH: 0.03 },
  { id: 'bolt', kind: 'handle', pos: [0.62, 0.2, AFT + 0.14], rot: [0, 0, 0], size: [0.05, 0.05, 0.05], interact: true, over: ['panel'] },
];

export const cabinItem = (id: string): LayoutItem => {
  const f = CABIN_LAYOUT.find((i) => i.id === id);
  if (!f) throw new Error(`cabin layout: no item ${id}`);
  return f;
};

/** Rail end points (cabin frame). */
export function railEnds(it: LayoutItem): [V3, V3] {
  const [rx, ry] = it.rot;
  // local +Z after Euler XYZ (rx, ry, 0)
  const d: V3 = [Math.sin(ry), -Math.sin(rx) * Math.cos(ry), Math.cos(rx) * Math.cos(ry)];
  const h = it.size[2] / 2;
  return [
    [it.pos[0] - d[0] * h, it.pos[1] - d[1] * h, it.pos[2] - d[2] * h],
    [it.pos[0] + d[0] * h, it.pos[1] + d[1] * h, it.pos[2] + d[2] * h],
  ];
}

/** Distance from a point to a rail (segment). */
export function railDistance(p: V3, a: V3, b: V3): number {
  const ab: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap: V3 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const t = Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2])));
  return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t);
}

/**
 * Where the body may be: the cabin box, the hatch tunnel (only when the hatch is open),
 * or outside behind the aft deck. Soft bounce at every wall.
 */
export function cabinClamp(hatchOpen: () => boolean, bounce = 0.35): (pos: V3, vel: V3) => void {
  const box = (pos: V3, vel: V3, b: Box): void => {
    for (let i = 0; i < 3; i++) {
      if (pos[i] < b.min[i]) {
        pos[i] = b.min[i];
        if (vel[i] < 0) vel[i] = -vel[i] * bounce;
      } else if (pos[i] > b.max[i]) {
        pos[i] = b.max[i];
        if (vel[i] > 0) vel[i] = -vel[i] * bounce;
      }
    }
  };
  return (pos, vel) => {
    const inDoor = hatchOpen() && Math.hypot(pos[0] - HATCH.x, pos[1] - HATCH.y) < HATCH.r - 0.12;
    const zIn = CABIN_BOX.max[2];
    const zOut = EVA_BOX.min[2];
    if (pos[2] <= zIn) box(pos, vel, CABIN_BOX);
    else if (pos[2] >= zOut) box(pos, vel, EVA_BOX);
    else if (inDoor) {
      // in the tunnel: free along z only
    } else {
      // between the two without the door: back to the nearer side
      const inside = pos[2] - zIn < zOut - pos[2];
      pos[2] = inside ? zIn : zOut;
      if (inside ? vel[2] > 0 : vel[2] < 0) vel[2] = -vel[2] * bounce;
    }
  };
}
