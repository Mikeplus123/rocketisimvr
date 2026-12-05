/**
 * Lego-like snapping (pure, no three.js). ONE function decides every attach, for VR hands
 * and the desktop hand alike:
 *
 * STACK  - a free node of the held group within 12 cm of a free OPPOSITE node of another
 *          group (held bottom -> target top, or held top -> target bottom). No angle
 *          requirement: the result is auto-aligned on the target axis, keeping the
 *          player's yaw snapped to 45 deg. The empty assembly mount is a lone top node.
 * SURFACE - a part with `radialAttach` whose attach point is within 10 cm of the side of
 *          any stack part: projected onto the cylinder (angle 15 deg steps, height 1 cm
 *          steps), facing out along the normal, with 1-4 symmetric copies.
 *
 * Groups are rocket trees (root part centre = group origin) with a world pose and a scale
 * (1/20 on the lab table). Distances are judged in world metres.
 */
import { getDef as catalogDef } from '../parts/catalog';
import type { DefLookup, NodeDef, NodeSide, PartDef } from '../parts/types';
import { computeLayout, layoutBounds, nodeSide, nodeY, type Layout, type Placement } from '../building/layout';
import { cloneTree, radialChildren, usedNodes, type Attach, type RocketTree } from '../building/rocketTree';
import { qInv, qMul, type Q4, type V3 } from './motion';

export const STACK_SNAP = 0.12;
export const SURFACE_SNAP = 0.1;
export const YAW_STEP = Math.PI / 4;
export const SURFACE_ANGLE_STEP = Math.PI / 12;
/** Surface height step in WORLD metres (1 cm as the player sees it). */
export const SURFACE_HEIGHT_STEP = 0.01;

export interface Pose {
  pos: V3;
  quat: Q4;
}

export interface SnapGroup {
  id: string;
  /** Parts of the group; the root part's centre is the group origin. Empty for the mount. */
  tree: RocketTree;
  /** World pose of the group origin. */
  pose: Pose;
  /** World metres per design metre. */
  scale: number;
  /** The empty assembly mount: a single top node at `pose.pos` that takes any stack part as the root. */
  mount?: boolean;
}

export interface SnapGhost {
  uid: string;
  defId: string;
  pose: Pose;
}

export interface SnapResult {
  /** Id of the group the held group joins. */
  target: string;
  kind: 'stack' | 'surface' | 'mount';
  /** World pose the plug part takes when attached. */
  pose: Pose;
  /** Part of the held group that plugs in (it becomes the root of the held piece). */
  plug: string;
  /** Part of the target it hangs on (null for the mount). */
  host: string | null;
  attach: Attach | null;
  /** Extra symmetric copies on the same host (surface only). */
  copies: Attach[];
  /** The held group re-rooted at the plug (flip applied): what gets grafted onto the host. */
  piece: RocketTree;
  /** World distance between the matched points (m) and 0..1 closeness (1 = on it). */
  dist: number;
  strength: number;
  /** World point of the matched node / surface point. */
  marker: V3;
  /** World pose of every part of the held piece, then of every copy (copy uids are temporary). */
  ghosts: SnapGhost[];
}

// ------------------------------------------------------------------ small vector maths
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const qY = (a: number): Q4 => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];
const qX = (a: number): Q4 => [Math.sin(a / 2), 0, 0, Math.cos(a / 2)];

export function rotate(q: Q4, v: V3): V3 {
  const r = qMul(qMul(q, [v[0], v[1], v[2], 0]), qInv(q));
  return [r[0], r[1], r[2]];
}
const snapStep = (v: number, step: number): number => Math.round(v / step) * step;
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Design-space point of a group -> world. */
export function groupToWorld(g: { pose: Pose; scale: number }, v: V3): V3 {
  return add(g.pose.pos, rotate(g.pose.quat, mul(v, g.scale)));
}
/** World point -> design space of a group. */
export function worldToGroup(g: { pose: Pose; scale: number }, p: V3): V3 {
  return mul(rotate(qInv(g.pose.quat), sub(p, g.pose.pos)), 1 / g.scale);
}
/** Orientation of a placed part inside its group (same as RocketView.applyPlacement: Euler XYZ). */
export const placementQuat = (pl: Placement): Q4 => qMul(qX(pl.flipped ? Math.PI : 0), qY(pl.rotY));
/** World pose of a placed part. */
export function partPose(g: { pose: Pose; scale: number }, pl: Placement): Pose {
  return { pos: groupToWorld(g, [pl.x, pl.y, pl.z]), quat: qMul(g.pose.quat, placementQuat(pl)) };
}

// ------------------------------------------------------------------ tree surgery (pure)
/** Can `uid` become the root of its tree? Only stack joints can be turned round. */
export function canReroot(tree: RocketTree, uid: string): boolean {
  for (let n = tree.nodes[uid]; n && n.parent; n = tree.nodes[n.parent]) if (n.attach?.kind !== 'stack') return false;
  return !!tree.nodes[uid];
}

/** Copy of the tree with `uid` as its root (the stack joints on the way are turned round). */
export function reroot(tree: RocketTree, uid: string): RocketTree {
  const t = cloneTree(tree);
  const path: string[] = [];
  for (let n: string | null = uid; n; n = t.nodes[n].parent) path.push(n);
  const att = path.map((id) => t.nodes[id].attach);
  for (let i = path.length - 1; i > 0; i--) {
    const child = t.nodes[path[i - 1]];
    const parent = t.nodes[path[i]];
    const a = att[i - 1];
    if (!a || a.kind !== 'stack') throw new Error('Only stack joints can be turned round');
    parent.children = parent.children.filter((c) => c !== child.uid);
    child.children.push(parent.uid);
    parent.parent = child.uid;
    parent.attach = { kind: 'stack', parentNode: a.childNode, childNode: a.parentNode };
    if (a.yaw) parent.attach.yaw = -a.yaw;
  }
  const r = t.nodes[uid];
  r.parent = null;
  r.attach = null;
  t.rootUid = uid;
  return t;
}

/** Copy of a tree with every uid renamed (symmetry copies). */
export function renameTree(tree: RocketTree, rename: (uid: string) => string, symTag: string): RocketTree {
  const t: RocketTree = { rootUid: tree.rootUid ? rename(tree.rootUid) : null, nodes: {} };
  for (const n of Object.values(tree.nodes)) {
    const c = { ...n, uid: rename(n.uid), parent: n.parent ? rename(n.parent) : null, children: n.children.map(rename), attach: n.attach ? { ...n.attach } : null };
    if (c.symGroup) c.symGroup = `${c.symGroup}/${symTag}`;
    t.nodes[c.uid] = c;
  }
  return t;
}

/** Hang `piece` (its root) on `hostUid` of `target` (mutates target). */
export function graft(target: RocketTree, piece: RocketTree, hostUid: string, attach: Attach, symGroup?: string): void {
  const host = target.nodes[hostUid];
  if (!host || !piece.rootUid) throw new Error('Nothing to graft');
  for (const n of Object.values(piece.nodes)) {
    if (target.nodes[n.uid]) throw new Error(`Part already in the tree: ${n.uid}`);
    target.nodes[n.uid] = { ...n, children: [...n.children], attach: n.attach ? { ...n.attach } : null };
  }
  const root = target.nodes[piece.rootUid];
  root.parent = hostUid;
  root.attach = { ...attach };
  if (symGroup) root.symGroup = symGroup;
  host.children.push(piece.rootUid);
}

// ------------------------------------------------------------------ candidates
interface HeldNode {
  uid: string;
  def: PartDef;
  node: NodeDef;
  /** Side after the optional flip. */
  side: NodeSide;
  flip: boolean;
  pos: V3;
}

interface TargetNode {
  group: SnapGroup;
  uid: string | null;
  node: NodeDef | null;
  side: NodeSide;
  pos: V3;
}

type LayoutOf = (tree: RocketTree) => Layout;
/** Per-call layout memo (each tree is laid out once per query). */
function memoLayout(getDef: DefLookup): LayoutOf {
  const m = new Map<RocketTree, Layout>();
  return (t) => {
    let l = m.get(t);
    if (!l) m.set(t, (l = computeLayout(t, getDef)));
    return l;
  };
}

function heldNodes(held: SnapGroup, pose: Pose, getDef: DefLookup, layoutOf: LayoutOf): HeldNode[] {
  const out: HeldNode[] = [];
  const lay = layoutOf(held.tree);
  const g = { pose, scale: held.scale };
  const single = Object.keys(held.tree.nodes).length === 1;
  for (const uid of Object.keys(held.tree.nodes)) {
    if (!canReroot(held.tree, uid)) continue;
    const def = getDef(held.tree.nodes[uid].defId);
    const pl = lay[uid];
    if (!pl) continue;
    const used = usedNodes(held.tree, uid);
    for (const n of def.nodes) {
      if (used.has(n.id) || n.accepts) continue; // inner nodes are never the plug
      const pos = groupToWorld(g, [pl.x, pl.y + nodeY(n, pl.flipped), pl.z]);
      out.push({ uid, def, node: n, side: nodeSide(n, pl.flipped), flip: false, pos });
      // a lone flippable part (separator, adapter) may go either way up
      if (single && def.flippable) out.push({ uid, def, node: n, side: nodeSide(n, !pl.flipped), flip: true, pos });
    }
  }
  return out;
}

function targetNodes(groups: SnapGroup[], heldId: string, getDef: DefLookup, layoutOf: LayoutOf): TargetNode[] {
  const out: TargetNode[] = [];
  for (const group of groups) {
    if (group.id === heldId) continue;
    if (group.mount) {
      if (!group.tree.rootUid) out.push({ group, uid: null, node: null, side: 'top', pos: group.pose.pos });
      continue;
    }
    const lay = layoutOf(group.tree);
    for (const uid of Object.keys(group.tree.nodes)) {
      const pl = lay[uid];
      if (!pl) continue;
      const def = getDef(group.tree.nodes[uid].defId);
      const used = usedNodes(group.tree, uid);
      for (const n of def.nodes) {
        if (used.has(n.id)) continue;
        out.push({ group, uid, node: n, side: nodeSide(n, pl.flipped), pos: groupToWorld(group, [pl.x, pl.y + nodeY(n, pl.flipped), pl.z]) });
      }
    }
  }
  return out;
}

function fits(h: HeldNode, t: TargetNode): boolean {
  if (h.side === t.side) return false;
  if (t.node?.accepts && !t.node.accepts.includes(h.def.category)) return false;
  return true;
}

/** World positions of every free node the held group could plug into (they pulse while holding). */
export function validNodes(held: SnapGroup, heldPose: Pose, groups: SnapGroup[], getDef: DefLookup = catalogDef): V3[] {
  const lo = memoLayout(getDef);
  const hs = heldNodes(held, heldPose, getDef, lo);
  return targetNodes(groups, held.id, getDef, lo).filter((t) => hs.some((h) => fits(h, t))).map((t) => t.pos);
}

/** Yaw (about the target's up axis) of a world orientation, measured in the target group's frame. */
function yawIn(group: SnapGroup, q: Q4): number {
  const r = qMul(qInv(group.pose.quat), q);
  const z = rotate(r, [0, 0, 1]);
  if (Math.hypot(z[0], z[2]) > 0.3) return Math.atan2(z[0], z[2]);
  const x = rotate(r, [1, 0, 0]);
  return Math.atan2(-x[2], x[0]);
}

interface Plan {
  target: SnapGroup;
  kind: SnapResult['kind'];
  plug: string;
  flip: boolean;
  host: string | null;
  attach: Attach | null;
  copies: Attach[];
  dist: number;
  marker: V3;
}

/**
 * Best attachment for the held group at `heldPose`, or null (= it just drops).
 * `allGroups` may include the held group itself (skipped by id).
 */
export function findSnap(
  heldGroup: SnapGroup,
  heldPose: Pose,
  allGroups: SnapGroup[],
  opts: { symmetry?: number; getDef?: DefLookup } = {},
): SnapResult | null {
  const getDef = opts.getDef ?? catalogDef;
  const symmetry = Math.max(1, Math.min(4, Math.round(opts.symmetry ?? 1)));
  const layoutOf = memoLayout(getDef);
  const heldLay = layoutOf(heldGroup.tree);
  const heldG = { pose: heldPose, scale: heldGroup.scale };
  let best: Plan | null = null;

  // ---- STACK: free node to free opposite node
  const hs = heldNodes(heldGroup, heldPose, getDef, layoutOf);
  for (const t of targetNodes(allGroups, heldGroup.id, getDef, layoutOf)) {
    for (const h of hs) {
      if (!fits(h, t)) continue;
      if (!t.uid && h.side !== 'bottom') continue;
      const dist = len(sub(h.pos, t.pos));
      if (dist > STACK_SNAP || (best && dist >= best.dist)) continue;
      let attach: Attach | null = null;
      if (t.uid && t.node) {
        const hostPl = layoutOf(t.group.tree)[t.uid];
        const plugQ = qMul(heldPose.quat, placementQuat(heldLay[h.uid]));
        const yaw = wrap(snapStep(wrap(yawIn(t.group, plugQ) - hostPl.rotY), YAW_STEP));
        attach = { kind: 'stack', parentNode: t.node.id, childNode: h.node.id };
        if (Math.abs(yaw) > 1e-6) attach.yaw = yaw;
      }
      best = { target: t.group, kind: t.uid ? 'stack' : 'mount', plug: h.uid, flip: h.flip, host: t.uid, attach, copies: [], dist, marker: t.pos };
    }
  }

  // ---- SURFACE: attach point onto the side of any stack part
  for (const uid of Object.keys(heldGroup.tree.nodes)) {
    const pdef = getDef(heldGroup.tree.nodes[uid].defId);
    if (!pdef.radialAttach || !canReroot(heldGroup.tree, uid)) continue;
    const pl = heldLay[uid];
    const off = pdef.radialAttach.offset;
    const A = groupToWorld(heldG, [pl.x - Math.sin(pl.rotY) * off, pl.y, pl.z - Math.cos(pl.rotY) * off]);
    for (const group of allGroups) {
      if (group.id === heldGroup.id || group.mount) continue;
      const lay = layoutOf(group.tree);
      const a = worldToGroup(group, A);
      for (const hid of Object.keys(group.tree.nodes)) {
        const hdef = getDef(group.tree.nodes[hid].defId);
        const hp = lay[hid];
        if (!hp || (!hdef.nodes.length && !hdef.radialHost)) continue;
        const d: V3 = [a[0] - hp.x, a[1] - hp.y, a[2] - hp.z];
        const rh = hdef.radialHost;
        let attach: Attach;
        let dist: number;
        let point: V3;
        if (rh?.single) {
          // radial separator: one fixed place on its outer face
          if (radialChildren(group.tree, hid).length || pdef.structure?.separator === 'radial') continue;
          point = [Math.sin(hp.rotY) * rh.radius, 0, Math.cos(hp.rotY) * rh.radius];
          dist = len(sub(d, point)) * group.scale;
          attach = { kind: 'radial', angle: 0, height: 0 };
        } else {
          const R = rh?.radius ?? hdef.radius;
          const hh = rh?.halfHeight ?? hdef.height / 2;
          const r = Math.hypot(d[0], d[2]);
          const yc = Math.max(-hh, Math.min(hh, d[1]));
          dist = Math.hypot(r - R, d[1] - yc) * group.scale;
          const angle = wrap(snapStep(wrap(Math.atan2(d[0], d[2]) - hp.rotY), SURFACE_ANGLE_STEP));
          const height = Math.max(-hh, Math.min(hh, snapStep(d[1], SURFACE_HEIGHT_STEP / group.scale)));
          attach = { kind: 'radial', angle, height };
          const wa = hp.rotY + angle;
          point = [Math.sin(wa) * R, height, Math.cos(wa) * R];
        }
        if (dist > SURFACE_SNAP || (best && dist >= best.dist)) continue;
        const copies: Attach[] = [];
        if (!rh?.single && attach.kind === 'radial') {
          for (let i = 1; i < symmetry; i++) copies.push({ kind: 'radial', angle: wrap(attach.angle + (i * Math.PI * 2) / symmetry), height: attach.height });
        }
        best = { target: group, kind: 'surface', plug: uid, flip: false, host: hid, attach, copies, dist, marker: groupToWorld(group, [hp.x + point[0], hp.y + point[1], hp.z + point[2]]) };
      }
    }
  }
  if (!best) return null;
  return resolve(best, heldGroup, getDef);
}

/** Build the piece, graft it on a scratch copy of the target and read back every ghost pose. */
function resolve(p: Plan, held: SnapGroup, getDef: DefLookup): SnapResult {
  const piece = reroot(held.tree, p.plug);
  if (p.flip) piece.nodes[p.plug].flipped = !piece.nodes[p.plug].flipped;
  const ghosts: SnapGhost[] = [];
  let tree: RocketTree;
  let frame: { pose: Pose; scale: number };
  const copyIds: string[][] = [];
  if (p.kind === 'mount') {
    tree = piece;
    // the new rocket's lowest point rests on the mount
    const lay = computeLayout(tree, getDef);
    const minY = layoutBounds(tree, lay, getDef).minY;
    frame = { pose: { pos: groupToWorld(p.target, [0, -minY, 0]), quat: p.target.pose.quat }, scale: p.target.scale };
  } else {
    tree = cloneTree(p.target.tree);
    graft(tree, piece, p.host!, p.attach!);
    p.copies.forEach((a, i) => {
      const c = renameTree(piece, (u) => `~${i + 1}:${u}`, String(i + 1));
      copyIds.push(Object.keys(c.nodes));
      graft(tree, c, p.host!, a);
    });
    frame = p.target;
  }
  const lay = computeLayout(tree, getDef);
  for (const uid of [...Object.keys(piece.nodes), ...copyIds.flat()]) {
    ghosts.push({ uid, defId: tree.nodes[uid].defId, pose: partPose(frame, lay[uid]) });
  }
  const limit = p.kind === 'surface' ? SURFACE_SNAP : STACK_SNAP;
  return {
    target: p.target.id, kind: p.kind, pose: partPose(frame, lay[p.plug]), plug: p.plug, host: p.host,
    attach: p.attach, copies: p.copies, piece, dist: p.dist, strength: Math.max(0, Math.min(1, 1 - p.dist / limit)),
    marker: p.marker, ghosts,
  };
}
