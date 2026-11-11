/**
 * Small helper to assemble rocket trees in code (tests, debug sample rocket).
 * Uses the same compatibility rules as hands-on building.
 */
import type { DefLookup } from '../parts/types';
import { matchStack } from './compat';
import { nodeSide } from './layout';
import { attachPart, createTree, setRoot, usedNodes, type RocketTree } from './rocketTree';

export class TreeBuilder {
  tree: RocketTree = createTree();
  private n = 0;
  private sym = 0;

  constructor(private getDef: DefLookup, private makeUid?: (defId: string) => string) {}

  private uid(defId: string): string {
    return this.makeUid ? this.makeUid(defId) : `p${++this.n}`;
  }

  root(defId: string): string {
    const uid = this.uid(defId);
    setRoot(this.tree, uid, defId);
    return uid;
  }

  /** Stack a part on the free top (or bottom) node of `parentUid`. */
  stack(parentUid: string, defId: string, side: 'top' | 'bottom' = 'top'): string {
    const parent = this.tree.nodes[parentUid];
    const pdef = this.getDef(parent.defId);
    const used = usedNodes(this.tree, parentUid);
    const cdef = this.getDef(defId);
    for (const pn of pdef.nodes) {
      if (used.has(pn.id) || nodeSide(pn, parent.flipped) !== side) continue;
      const m = matchStack(pn, parent.flipped, cdef);
      if (!m.ok) continue;
      const uid = this.uid(defId);
      attachPart(this.tree, parentUid, uid, defId, { kind: 'stack', parentNode: pn.id, childNode: m.childNode }, m.flipped);
      return uid;
    }
    throw new Error(`Cannot stack ${defId} on ${parent.defId} (${side})`);
  }

  /** Stack a list of parts upwards, starting on `parentUid`. Returns their uids. */
  stackUp(parentUid: string, defIds: string[]): string[] {
    const out: string[] = [];
    let cur = parentUid;
    for (const id of defIds) {
      cur = this.stack(cur, id, 'top');
      out.push(cur);
    }
    return out;
  }

  /** Attach `count` copies around the side of `parentUid`. */
  radial(parentUid: string, defId: string, count = 1, height = 0, angle0 = 0): string[] {
    const group = count > 1 ? `s${++this.sym}` : undefined;
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
      const uid = this.uid(defId);
      const angle = angle0 + (i * Math.PI * 2) / count;
      attachPart(this.tree, parentUid, uid, defId, { kind: 'radial', angle, height }, false, group);
      out.push(uid);
    }
    return out;
  }
}
