/**
 * Snapping: given where the player is looking and which part is held, find
 * the attachment the player most likely wants. Pure math in the rocket's
 * local frame (root part centre = origin) - no Three.js.
 */
import { CONFIG } from '../config';
import type { DefLookup, PartDef } from '../parts/types';
import { matchStack } from './compat';
import { nodeY, placeChild, type Layout, type Placement } from './layout';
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
  /** Where to draw the glowing node marker (rocket-local). */
  marker: Vec3;
  markerRadius: number;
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

function stackSnap(q: SnapQuery): SnapResult | null {
  if (!q.held.nodes.length) return null;
  const B = CONFIG.building;
  let best: { node: FreeNode; score: number } | null = null;
  for (const fn of freeNodes(q.tree, q.layout, q.getDef, q.held)) {
    const rx = fn.pos[0] - q.origin[0];
    const ry = fn.pos[1] - q.origin[1];
    const rz = fn.pos[2] - q.origin[2];
    const t = rx * q.dir[0] + ry * q.dir[1] + rz * q.dir[2];
    if (t < 0.3 || t > B.reach) continue;
    const perp = Math.hypot(rx - q.dir[0] * t, ry - q.dir[1] * t, rz - q.dir[2] * t);
    const limit = B.snapRadius + fn.radius * 0.6;
    if (perp > limit) continue;
    // prefer compatible nodes, then the one closest to the crosshair
    const score = perp / limit + (fn.compatible ? 0 : 10);
    if (!best || score < best.score) best = { node: fn, score };
  }
  if (!best) return null;
  const fn = best.node;
  const parent = q.tree.nodes[fn.uid];
  const pdef = q.getDef(parent.defId);
  const pn = pdef.nodes.find((n) => n.id === fn.nodeId)!;
  const m = matchStack(pn, parent.flipped, q.held);
  const base = { kind: 'stack' as const, marker: fn.pos, markerRadius: fn.radius };
  if (!m.ok) return { ...base, ok: false, reason: m.reason, targets: [] };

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

function radialSnap(q: SnapQuery): SnapResult | null {
  if (!q.held.radialAttach || !q.hit) return null;
  const B = CONFIG.building;
  const host = q.tree.nodes[q.hit.uid];
  if (!host) return null;
  const hdef = q.getDef(host.defId);
  const pl = q.layout[host.uid];
  const base = { kind: 'radial' as const, marker: q.hit.point, markerRadius: 0.22 };
  if (!hdef.radialHost) return { ...base, ok: false, reason: 'Side parts mount on tanks and boosters', targets: [] };
  const rh = hdef.radialHost;

  if (rh.single) {
    if (q.held.structure?.separator === 'radial') {
      return { ...base, ok: false, reason: 'Hang a booster or tank on the separator', targets: [] };
    }
    if (radialChildren(q.tree, host.uid).length) {
      return { ...base, ok: false, reason: 'This separator already carries a part', targets: [] };
    }
    const hosts = [host.uid];
    if (q.symmetry > 1) {
      for (const sib of symSiblings(q.tree, host.uid)) if (!radialChildren(q.tree, sib).length) hosts.push(sib);
    }
    const attach: Attach = { kind: 'radial', angle: 0, height: 0 };
    const targets = hosts.map((uid) => ({
      parentUid: uid, attach, flipped: false,
      placement: placeChild(hdef, q.layout[uid], q.held, attach, false),
    }));
    return { ...base, ok: true, targets, marker: [targets[0].placement.x, targets[0].placement.y, targets[0].placement.z] };
  }

  const world = Math.atan2(q.hit.point[0] - pl.x, q.hit.point[2] - pl.z);
  const angle0 = snapTo(world - pl.rotY, B.radialAngleStep) + q.scrollAngle;
  const margin = Math.min(0.2, rh.halfHeight * 0.5);
  const lim = rh.halfHeight - margin;
  const height = Math.max(-lim, Math.min(lim, snapTo(q.hit.point[1] - pl.y, B.radialHeightStep)));
  const targets: SnapTarget[] = [];
  for (let i = 0; i < q.symmetry; i++) {
    const attach: Attach = { kind: 'radial', angle: angle0 + (i * Math.PI * 2) / q.symmetry, height };
    targets.push({ parentUid: host.uid, attach, flipped: false, placement: placeChild(hdef, pl, q.held, attach, false) });
  }
  const a = pl.rotY + angle0;
  return {
    ...base, ok: true, targets,
    marker: [pl.x + Math.sin(a) * rh.radius, pl.y + height, pl.z + Math.cos(a) * rh.radius],
  };
}

/**
 * Best attachment for the held part, or null if the player is not aiming at
 * anything attachable. Compatible options win over incompatible ones; stack
 * nodes win over side mounting.
 */
export function findSnap(q: SnapQuery): SnapResult | null {
  const stack = stackSnap(q);
  if (stack?.ok) return stack;
  const radial = radialSnap(q);
  if (radial?.ok) return radial;
  return stack ?? radial;
}
