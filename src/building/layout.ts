/**
 * Turns the rocket tree into positions. Pure math, no Three.js, so the
 * simulation (centre of mass / pressure) and the renderer share one layout.
 *
 * Frame: the root part's centre is the origin, +Y is up the rocket.
 */
import type { DefLookup, NodeDef, NodeSide, PartDef } from '../parts/types';
import type { RocketTree } from './rocketTree';

export interface Placement {
  x: number;
  y: number;
  z: number;
  /** Rotation about the vertical axis (radians). */
  rotY: number;
  flipped: boolean;
}

export type Layout = Record<string, Placement>;

export function findNode(def: PartDef, nodeId: string): NodeDef {
  const n = def.nodes.find((x) => x.id === nodeId);
  if (!n) throw new Error(`Part ${def.id} has no node "${nodeId}"`);
  return n;
}

/** Node height relative to the part centre, after an optional flip. */
export function nodeY(node: NodeDef, flipped: boolean): number {
  return flipped ? -node.y : node.y;
}

/** Which way the node faces after an optional flip. */
export function nodeSide(node: NodeDef, flipped: boolean): NodeSide {
  if (!flipped) return node.side;
  return node.side === 'top' ? 'bottom' : 'top';
}

/** Position of a child given its parent's placement and how it is attached. */
export function placeChild(
  parentDef: PartDef,
  parentPl: Placement,
  childDef: PartDef,
  attach: NonNullable<RocketTree['nodes'][string]['attach']>,
  childFlipped: boolean,
): Placement {
  if (attach.kind === 'stack') {
    const pn = findNode(parentDef, attach.parentNode);
    const cn = findNode(childDef, attach.childNode);
    const y = parentPl.y + nodeY(pn, parentPl.flipped) - nodeY(cn, childFlipped);
    return { x: parentPl.x, y, z: parentPl.z, rotY: parentPl.rotY + (attach.yaw ?? 0), flipped: childFlipped };
  }
  const hostR = parentDef.radialHost?.radius ?? parentDef.radius;
  const off = childDef.radialAttach?.offset ?? 0;
  const ang = parentPl.rotY + attach.angle;
  const d = hostR + off;
  return {
    x: parentPl.x + Math.sin(ang) * d,
    y: parentPl.y + attach.height,
    z: parentPl.z + Math.cos(ang) * d,
    rotY: ang,
    flipped: childFlipped,
  };
}

export function computeLayout(tree: RocketTree, getDef: DefLookup): Layout {
  const layout: Layout = {};
  if (!tree.rootUid) return layout;
  const root = tree.nodes[tree.rootUid];
  layout[root.uid] = { x: 0, y: 0, z: 0, rotY: 0, flipped: root.flipped };
  const walk = (uid: string) => {
    const node = tree.nodes[uid];
    const def = getDef(node.defId);
    const pl = layout[uid];
    for (const cid of node.children) {
      const child = tree.nodes[cid];
      if (!child.attach) continue;
      layout[cid] = placeChild(def, pl, getDef(child.defId), child.attach, child.flipped);
      walk(cid);
    }
  };
  walk(root.uid);
  return layout;
}

export interface Bounds {
  minY: number;
  maxY: number;
  /** Largest horizontal distance from the root axis. */
  maxR: number;
}

export function layoutBounds(tree: RocketTree, layout: Layout, getDef: DefLookup): Bounds {
  let minY = Infinity;
  let maxY = -Infinity;
  let maxR = 0;
  for (const uid of Object.keys(layout)) {
    const def = getDef(tree.nodes[uid].defId);
    const pl = layout[uid];
    minY = Math.min(minY, pl.y - def.height / 2);
    maxY = Math.max(maxY, pl.y + def.height / 2);
    maxR = Math.max(maxR, Math.hypot(pl.x, pl.z) + def.radius);
  }
  if (!isFinite(minY)) return { minY: 0, maxY: 0, maxR: 0 };
  return { minY, maxY, maxR };
}
