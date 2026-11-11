/**
 * Default staging, derived automatically from separators.
 *
 * Idea: find the "control" part (the flight computer, or the topmost part if
 * there is none). Every separator cuts the rocket in two; the side that does
 * NOT contain the control part is thrown away when that separator fires.
 * Separators further from the control part fire first (boosters, then the
 * first stage, then the second...).
 *
 * Pure functions, no Three.js.
 */
import type { DefLookup } from '../parts/types';
import type { RocketTree } from '../building/rocketTree';
import type { Layout } from '../building/layout';

export interface SeparationEvent {
  /** Separators that fire together (symmetric copies). */
  separators: string[];
  kind: 'stack' | 'radial';
  /** How many separators sit between these and the control part (>= 1). */
  depth: number;
  /** Every part that falls away, including the separators themselves. */
  jettison: string[];
}

export interface Structure {
  /** The part that always stays (flight computer or topmost part). */
  control: string | null;
  /**
   * For each part: the separators between it and the control part, nearest
   * the control part first. Parts with the same chain form one "segment".
   */
  chain: Record<string, string[]>;
  /** Separation events in default firing order. */
  events: SeparationEvent[];
}

/** Segment id = the separator that will carry this part away ('' = never dropped). */
export function segmentOf(structure: Structure, uid: string): string {
  const c = structure.chain[uid];
  return c && c.length ? c[c.length - 1] : '';
}

function pickControl(tree: RocketTree, getDef: DefLookup, layout: Layout): string | null {
  const uids = Object.keys(tree.nodes);
  if (!uids.length) return null;
  const brains = uids.filter((u) => getDef(tree.nodes[u].defId).brain);
  const pool = brains.length ? brains : uids;
  let best = pool[0];
  for (const u of pool) {
    if ((layout[u]?.y ?? 0) > (layout[best]?.y ?? 0)) best = u;
  }
  return best;
}

export function analyzeStructure(tree: RocketTree, getDef: DefLookup, layout: Layout): Structure {
  const control = pickControl(tree, getDef, layout);
  const chain: Record<string, string[]> = {};
  if (!control) return { control, chain, events: [] };

  // Breadth-first walk outwards from the control part.
  chain[control] = [];
  const queue = [control];
  while (queue.length) {
    const uid = queue.shift()!;
    const node = tree.nodes[uid];
    const neighbours = [...node.children];
    if (node.parent) neighbours.push(node.parent);
    for (const n of neighbours) {
      if (chain[n]) continue;
      const isSep = !!getDef(tree.nodes[n].defId).structure?.separator;
      chain[n] = isSep ? [...chain[uid], n] : chain[uid];
      queue.push(n);
    }
  }

  // One event per separator, merging symmetric copies.
  const events: SeparationEvent[] = [];
  const bySym = new Map<string, SeparationEvent>();
  for (const uid of Object.keys(tree.nodes)) {
    const node = tree.nodes[uid];
    const sep = getDef(node.defId).structure?.separator;
    if (!sep || uid === control) continue;
    const depth = chain[uid].length;
    const key = node.symGroup ? `${node.symGroup}|${depth}` : '';
    const existing = key ? bySym.get(key) : undefined;
    if (existing) {
      existing.separators.push(uid);
    } else {
      const ev: SeparationEvent = { separators: [uid], kind: sep, depth, jettison: [] };
      events.push(ev);
      if (key) bySym.set(key, ev);
    }
  }
  for (const ev of events) {
    const seps = new Set(ev.separators);
    ev.jettison = Object.keys(chain).filter((u) => chain[u].some((s) => seps.has(s)));
  }
  const lowest = (ev: SeparationEvent) => Math.min(...ev.separators.map((s) => layout[s]?.y ?? 0));
  events.sort((a, b) => {
    if (a.depth !== b.depth) return b.depth - a.depth;
    if (a.kind !== b.kind) return a.kind === 'radial' ? -1 : 1;
    return lowest(a) - lowest(b);
  });
  return { control, chain, events };
}
