/**
 * Attachment rules (pure): which node of a held part fits a given free node.
 */
import type { NodeDef, PartDef } from '../parts/types';
import { nodeSide } from './layout';

export type StackMatch =
  | { ok: true; childNode: string; flipped: boolean }
  | { ok: false; reason: string };

/**
 * Finds the node on `child` that can mate with `parentNode`.
 * Stack nodes must face each other and have the same size class.
 * Flippable parts (adapters, separators) are turned over automatically.
 */
export function matchStack(
  parentNode: NodeDef,
  parentFlipped: boolean,
  child: PartDef,
): StackMatch {
  if (!child.nodes.length) return { ok: false, reason: 'This part mounts on the side of a tank' };
  if (parentNode.accepts && !parentNode.accepts.includes(child.category)) {
    return { ok: false, reason: 'Only a payload fits inside the fairing' };
  }
  const want = nodeSide(parentNode, parentFlipped) === 'top' ? 'bottom' : 'top';
  let facing = false;
  const flips = child.flippable ? [false, true] : [false];
  for (const flipped of flips) {
    for (const cn of child.nodes) {
      if (cn.accepts) continue; // inner nodes are never the "plug" side
      if (nodeSide(cn, flipped) !== want) continue;
      facing = true;
      if (cn.size === parentNode.size) return { ok: true, childNode: cn.id, flipped };
    }
  }
  if (facing) return { ok: false, reason: 'Size mismatch - use an adapter' };
  return { ok: false, reason: want === 'bottom' ? 'Nothing can stack on top of this part' : 'This part cannot hang below' };
}
