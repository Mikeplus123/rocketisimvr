/**
 * Snapping: given where the player is looking and which part is held, find
 * the attachment the player most likely wants. Pure math in the rocket's
 * local frame (root part centre = origin) - no Three.js.
 */
import { CONFIG } from '../config';
import type { DefLookup, PartDef } from '../parts/types';
import { matchStack } from './compat';
import { nodeSide, nodeY, placeChild, type Layout, type Placement } from './layout';
import { radialChildren, symSiblings, usedNodes, type Attach, type RocketTree } from './rocketTree';

export type Vec3 = [number, number, number];

export interface SnapTarget {
  parentUid: string;
  attach: Attach;
  flipped: boolean;
  placement: Placement;
}

export interface SnapResult {
  ok: boolean;
  reason?: string;
  kind: 'stack' | 'radial';
  /** One entry per symmetric copy (empty when not ok). */
  targets: SnapTarget[];
  /** Where the part would roughly go when not ok (drawn as a red ghost). */
  preview?: Placement;
  /** Where to draw the glowing node marker (rocket-local). */
  marker: Vec3;
  markerRadius: number;
  /** Identity of the chosen node, used for hysteresis: 's:uid:node' or 'r:uid'. */
  key: string;
  /** Radial only: snapped angle / height before the scroll offset. */
  baseAngle?: number;
  height?: number;
}

/** What was chosen last frame; keeps the choice stable (no flicker). */
export interface SnapMemory {
  key: string;
  baseAngle?: number;
  height?: number;
}

export interface SnapQuery {
  tree: RocketTree;
  layout: Layout;
  getDef: DefLookup;
  held: PartDef;
  /** View ray in rocket-local coordinates. */
  origin: Vec3;
  dir: Vec3;
  /** Part of the rocket under the crosshair, with the hit point (rocket-local). */
  hit: { uid: string; point: Vec3 } | null;
  /** 1, 2, 3 or 4 symmetric copies. */
  symmetry: number;
  /** Extra rotation from the scroll wheel (radians). */
  scrollAngle: number;
  /** Last frame's choice (hysteresis). */
  prev?: SnapMemory | null;
}

export interface FreeNode {
  uid: string;
  nodeId: string;
  pos: Vec3;
  radius: number;
  compatible: boolean;
}

const snapTo = (v: number, step: number) => Math.round(v / step) * step;

/** Every unoccupied stack node on the rocket, flagged by whether `held` fits it. */
export function freeNodes(tree: RocketTree, layout: Layout, getDef: DefLookup, held: PartDef): FreeNode[] {
  const out: FreeNode[] = [];
  for (const uid of Object.keys(tree.nodes)) {
    const node = tree.nodes[uid];
    const def = getDef(node.defId);
    const pl = layout[uid];
    if (!pl) continue;
    const used = usedNodes(tree, uid);
    for (const n of def.nodes) {
      if (used.has(n.id)) continue;
      out.push({
        uid, nodeId: n.id,
        pos: [pl.x, pl.y + nodeY(n, pl.flipped), pl.z],
        radius: CONFIG.sizes[n.size] / 2,
        compatible: matchStack(n, pl.flipped, held).ok,
      });
    }
  }
  return out;
}

/** Hysteresis: the current node gets this much head start (metres in hit mode). */
const KEEP_BONUS_HIT = 0.6;
/** ... and this much in ray mode (fraction of the snap radius). */
const KEEP_BONUS_RAY = 0.35;

function stackKey(fn: FreeNode): string {
  return `s:${fn.uid}:${fn.nodeId}`;
}

function stackSnap(q: SnapQuery): SnapResult | null {
  if (!q.held.nodes.length) return null;
  const B = CONFIG.building;
  const prevKey = q.prev?.key;
  let best: { node: FreeNode; score: number } | null = null;
  for (const fn of freeNodes(q.tree, q.layout, q.getDef, q.held)) {
    let score: number;
    if (q.hit) {
      // Aiming at the rocket: the node nearest to the point the player LOOKS at wins.
      const d = Math.hypot(fn.pos[0] - q.hit.point[0], fn.pos[1] - q.hit.point[1], fn.pos[2] - q.hit.point[2]);
      const limit = B.hitSnapRadius + fn.radius;
      if (d > limit) continue;
      score = d - (fn.uid === q.hit.uid ? 0.35 : 0);
      if (stackKey(fn) === prevKey) score -= KEEP_BONUS_HIT;
    } else {
      // Aiming past the rocket: closest node to the view ray.
      const rx = fn.pos[0] - q.origin[0];
      const ry = fn.pos[1] - q.origin[1];
      const rz = fn.pos[2] - q.origin[2];
      const t = rx * q.dir[0] + ry * q.dir[1] + rz * q.dir[2];
      if (t < 0.3 || t > B.reach) continue;
      const perp = Math.hypot(rx - q.dir[0] * t, ry - q.dir[1] * t, rz - q.dir[2] * t);
      const keep = stackKey(fn) === prevKey;
      const limit = (B.snapRadius + fn.radius * 0.6) * (keep ? 1.3 : 1);
      if (perp > limit) continue;
      score = perp / limit - (keep ? KEEP_BONUS_RAY : 0);
    }
    // compatible nodes always beat incompatible ones
    if (!fn.compatible) score += 100;
    if (!best || score < best.score) best = { node: fn, score };
  }
  if (!best) return null;
  const fn = best.node;
  const parent = q.tree.nodes[fn.uid];
  const pdef = q.getDef(parent.defId);
  const pn = pdef.nodes.find((n) => n.id === fn.nodeId)!;
  const ppl = q.layout[fn.uid];
  const m = matchStack(pn, ppl.flipped, q.held);
  const base = { kind: 'stack' as const, marker: fn.pos, markerRadius: fn.radius, key: stackKey(fn) };
  if (!m.ok) {
    // red preview: centred on the node, on the side it faces
    const up = nodeSide(pn, ppl.flipped) === 'top' ? 1 : -1;
    const preview: Placement = { x: fn.pos[0], y: fn.pos[1] + (up * q.held.height) / 2, z: fn.pos[2], rotY: ppl.rotY, flipped: false };
    return { ...base, ok: false, reason: m.reason, targets: [], preview };
  }

  // With symmetry on, mirror onto the same node of symmetric siblings.
  const parents = [fn.uid];
  if (q.symmetry > 1) {
    for (const sib of symSiblings(q.tree, fn.uid)) {
      if (!usedNodes(q.tree, sib).has(fn.nodeId)) parents.push(sib);
    }
  }
  const targets: SnapTarget[] = parents.map((uid) => {
    const attach: Attach = { kind: 'stack', parentNode: fn.nodeId, childNode: m.childNode };
    return {
      parentUid: uid, attach, flipped: m.flipped,
      placement: placeChild(q.getDef(q.tree.nodes[uid].defId), q.layout[uid], q.held, attach, m.flipped),
    };
  });
  return { ...base, ok: true, targets };
}

/** Smallest signed difference between two angles. */
function angleDiff(a: number, b: number): number {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

function radialSnap(q: SnapQuery): SnapResult | null {
  if (!q.held.radialAttach || !q.hit) return null;
  const B = CONFIG.building;
  const host = q.tree.nodes[q.hit.uid];
  if (!host) return null;
  const hdef = q.getDef(host.defId);
  const pl = q.layout[host.uid];
  const key = `r:${host.uid}`;
  const base = { kind: 'radial' as const, marker: q.hit.point, markerRadius: 0.22, key };
  const world = Math.atan2(q.hit.point[0] - pl.x, q.hit.point[2] - pl.z);
  if (!hdef.radialHost) {
    const attach: Attach = { kind: 'radial', angle: world - pl.rotY, height: Math.max(-hdef.height / 2, Math.min(hdef.height / 2, q.hit.point[1] - pl.y)) };
    const preview = placeChild(hdef, pl, q.held, attach, false);
    return { ...base, ok: false, reason: 'Side parts mount on tanks and boosters', targets: [], preview };
  }
  const rh = hdef.radialHost;

  if (rh.single) {
    const attach: Attach = { kind: 'radial', angle: 0, height: 0 };
    const preview = placeChild(hdef, pl, q.held, attach, false);
    if (q.held.structure?.separator === 'radial') {
      return { ...base, ok: false, reason: 'Hang a booster or tank on the separator', targets: [], preview };
    }
    if (radialChildren(q.tree, host.uid).length) {
      return { ...base, ok: false, reason: 'This separator already carries a part', targets: [], preview };
    }
    const hosts = [host.uid];
    if (q.symmetry > 1) {
      for (const sib of symSiblings(q.tree, host.uid)) if (!radialChildren(q.tree, sib).length) hosts.push(sib);
    }
    const targets = hosts.map((uid) => ({
      parentUid: uid, attach, flipped: false,
      placement: placeChild(hdef, q.layout[uid], q.held, attach, false),
    }));
    return { ...base, ok: true, targets, marker: [targets[0].placement.x, targets[0].placement.y, targets[0].placement.z] };
  }

  // angle and height snap to steps; keep last frame's step until the aim is clearly in another one
  const raw = world - pl.rotY;
  let baseAngle = snapTo(raw, B.radialAngleStep);
  const keep = q.prev?.key === key;
  if (keep && q.prev!.baseAngle !== undefined && Math.abs(angleDiff(raw, q.prev!.baseAngle)) < B.radialAngleStep * 0.75) {
    baseAngle = q.prev!.baseAngle;
  }
  const margin = Math.min(0.2, rh.halfHeight * 0.5);
  const lim = rh.halfHeight - margin;
  const rawH = q.hit.point[1] - pl.y;
  let height = snapTo(rawH, B.radialHeightStep);
  if (keep && q.prev!.height !== undefined && Math.abs(rawH - q.prev!.height) < B.radialHeightStep * 0.8) height = q.prev!.height;
  height = Math.max(-lim, Math.min(lim, height));
  const angle0 = baseAngle + q.scrollAngle;
  const targets: SnapTarget[] = [];
  for (let i = 0; i < q.symmetry; i++) {
    const attach: Attach = { kind: 'radial', angle: angle0 + (i * Math.PI * 2) / q.symmetry, height };
    targets.push({ parentUid: host.uid, attach, flipped: false, placement: placeChild(hdef, pl, q.held, attach, false) });
  }
  const a = pl.rotY + angle0;
  return {
    ...base, ok: true, targets, baseAngle, height,
    marker: [pl.x + Math.sin(a) * rh.radius, pl.y + height, pl.z + Math.cos(a) * rh.radius],
  };
}

/**
 * Best attachment for the held part, or null if the player is not aiming at
 * anything attachable. Compatible options win over incompatible ones. For
 * parts that can go either way (small tanks, boosters) the stack node wins
 * only when the crosshair is near it; otherwise the part goes on the side.
 */
export function findSnap(q: SnapQuery): SnapResult | null {
  const stack = stackSnap(q);
  const radial = radialSnap(q);
  if (stack?.ok && radial?.ok && q.hit) {
    const dy = Math.abs(q.hit.point[1] - stack.marker[1]);
    const keepRadial = q.prev?.key === radial.key;
    const near = CONFIG.building.stackPreferDistance * (keepRadial ? 0.6 : stack.key === q.prev?.key ? 1.4 : 1);
    return dy < near ? stack : radial;
  }
  if (stack?.ok) return stack;
  if (radial?.ok) return radial;
  return stack ?? radial;
}
