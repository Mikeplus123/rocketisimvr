/**
 * The rocket as a tree of parts, independent of any meshes.
 * Plain serializable data + pure helper functions (no Three.js).
 */

export interface StackAttach {
  kind: 'stack';
  /** Node id on the parent part. */
  parentNode: string;
  /** Node id on this part. */
  childNode: string;
  /** Extra turn about the stack axis relative to the parent (radians, multiples of 45 deg). Missing = 0. */
  yaw?: number;
}

export interface RadialAttach {
  kind: 'radial';
  /** Angle around the parent axis (radians, in the parent's frame). */
  angle: number;
  /** Height relative to the parent centre (m). */
  height: number;
}

export type Attach = StackAttach | RadialAttach;

export interface RocketNode {
  uid: string;
  defId: string;
  parent: string | null;
  /** How this part hangs on its parent; null for the root. */
  attach: Attach | null;
  /** Mounted upside-down (adapters, separators). */
  flipped: boolean;
  children: string[];
  /** Parts placed together with symmetry share a group id. */
  symGroup?: string;
}

export interface RocketTree {
  rootUid: string | null;
  nodes: Record<string, RocketNode>;
  /**
   * Reserved for the manual staging editor (later milestone):
   * separator uid -> stage index override.
   */
  stageOverrides?: Record<string, number>;
}

export function createTree(): RocketTree {
  return { rootUid: null, nodes: {} };
}

export function isEmpty(tree: RocketTree): boolean {
  return tree.rootUid === null;
}

export function partCount(tree: RocketTree): number {
  return Object.keys(tree.nodes).length;
}

export function setRoot(tree: RocketTree, uid: string, defId: string, flipped = false): void {
  if (tree.rootUid) throw new Error('Rocket already has a root part');
  tree.nodes[uid] = { uid, defId, parent: null, attach: null, flipped, children: [] };
  tree.rootUid = uid;
}

export function attachPart(
  tree: RocketTree,
  parentUid: string,
  uid: string,
  defId: string,
  attach: Attach,
  flipped = false,
  symGroup?: string,
): void {
  const parent = tree.nodes[parentUid];
  if (!parent) throw new Error(`No such parent part: ${parentUid}`);
  if (tree.nodes[uid]) throw new Error(`Part already attached: ${uid}`);
  const node: RocketNode = { uid, defId, parent: parentUid, attach, flipped, children: [] };
  if (symGroup) node.symGroup = symGroup;
  tree.nodes[uid] = node;
  parent.children.push(uid);
}

/** uid followed by all of its descendants (depth-first). */
export function subtree(tree: RocketTree, uid: string): string[] {
  const out: string[] = [];
  const walk = (id: string) => {
    const n = tree.nodes[id];
    if (!n) return;
    out.push(id);
    n.children.forEach(walk);
  };
  walk(uid);
  return out;
}

/** Removes a part and everything attached to it. Returns the removed nodes (target first). */
export function removeSubtree(tree: RocketTree, uid: string): RocketNode[] {
  const node = tree.nodes[uid];
  if (!node) return [];
  const ids = subtree(tree, uid);
  const removed = ids.map((id) => tree.nodes[id]);
  if (node.parent) {
    const parent = tree.nodes[node.parent];
    parent.children = parent.children.filter((c) => c !== uid);
  } else {
    tree.rootUid = null;
  }
  ids.forEach((id) => delete tree.nodes[id]);
  return removed;
}

/** Stack node ids on this part that already have something attached. */
export function usedNodes(tree: RocketTree, uid: string): Set<string> {
  const used = new Set<string>();
  const node = tree.nodes[uid];
  if (!node) return used;
  if (node.attach?.kind === 'stack') used.add(node.attach.childNode);
  for (const c of node.children) {
    const a = tree.nodes[c].attach;
    if (a?.kind === 'stack') used.add(a.parentNode);
  }
  return used;
}

/** uid of the part connected at the given stack node of `uid`, if any. */
export function partAtNode(tree: RocketTree, uid: string, nodeId: string): string | null {
  const node = tree.nodes[uid];
  if (!node) return null;
  if (node.attach?.kind === 'stack' && node.attach.childNode === nodeId) return node.parent;
  for (const c of node.children) {
    const a = tree.nodes[c].attach;
    if (a?.kind === 'stack' && a.parentNode === nodeId) return c;
  }
  return null;
}

/** Number of radially attached children on a part. */
export function radialChildren(tree: RocketTree, uid: string): string[] {
  const node = tree.nodes[uid];
  if (!node) return [];
  return node.children.filter((c) => tree.nodes[c].attach?.kind === 'radial');
}

/** Other members of the same symmetry group (excluding uid itself). */
export function symSiblings(tree: RocketTree, uid: string): string[] {
  const g = tree.nodes[uid]?.symGroup;
  if (!g) return [];
  return Object.values(tree.nodes)
    .filter((n) => n.symGroup === g && n.uid !== uid)
    .map((n) => n.uid);
}

export function cloneTree(tree: RocketTree): RocketTree {
  return JSON.parse(JSON.stringify(tree)) as RocketTree;
}
