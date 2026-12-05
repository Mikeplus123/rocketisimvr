import { describe, expect, it } from 'vitest';
import { getDef } from '../parts/catalog';
import { computeLayout } from '../building/layout';
import { createTree, type RocketTree } from '../building/rocketTree';
import { TreeBuilder } from '../building/treeBuilder';
import type { Q4, V3 } from './motion';
import {
  findSnap, graft, groupToWorld, qY, reroot, rotate, validNodes,
  STACK_SNAP, SURFACE_SNAP, SURFACE_ANGLE_STEP, SURFACE_HEIGHT_STEP, YAW_STEP, type Pose, type SnapGroup,
} from './snap';

const S = 1 / 20;
const I: Q4 = [0, 0, 0, 1];
const qX = (a: number): Q4 => [Math.sin(a / 2), 0, 0, Math.cos(a / 2)];

let n = 0;
const builder = () => new TreeBuilder(getDef, () => `u${n++}`);

function single(defId: string, id = `h${n++}`): SnapGroup {
  const tree = createTree();
  tree.rootUid = id;
  tree.nodes[id] = { uid: id, defId, parent: null, attach: null, flipped: false, children: [] };
  return { id, tree, pose: { pos: [0, 0, 0], quat: I }, scale: S };
}

function group(tree: RocketTree, pos: V3 = [0, 1, 0], quat: Q4 = I, id = 'rocket'): SnapGroup {
  return { id, tree, pose: { pos, quat }, scale: S };
}

const mount = (pos: V3 = [0, 1, 0]): SnapGroup => ({ id: 'mount', tree: createTree(), pose: { pos, quat: I }, scale: S, mount: true });

/** Pose of a held single part such that its node `nodeY` (design m, part-local) sits at `p`. */
function poseWithNodeAt(nodeY: number, p: V3, quat: Q4 = I): Pose {
  const off = rotate(quat, [0, nodeY * S, 0]);
  return { pos: [p[0] - off[0], p[1] - off[1], p[2] - off[2]], quat };
}

const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('findSnap: mount', () => {
  it('a stack part whose bottom node is near the empty mount becomes the root', () => {
    const held = single('engine-spark');
    const r = findSnap(held, poseWithNodeAt(-0.75, [0.05, 1.04, 0]), [mount()]);
    expect(r?.kind).toBe('mount');
    expect(r?.target).toBe('mount');
    expect(r?.host).toBeNull();
    // ghost bottom rests exactly on the mount
    expect(r!.pose.pos[1] - 0.75 * S).toBeCloseTo(1, 6);
    expect(r!.pose.pos[0]).toBeCloseTo(0, 6);
  });

  it('nothing beyond 12 cm: the part just drops', () => {
    const held = single('engine-spark');
    expect(findSnap(held, poseWithNodeAt(-0.75, [0, 1 + STACK_SNAP + 0.01, 0]), [mount()])).toBeNull();
  });

  it('surface-only parts cannot be the root', () => {
    const held = single('fin');
    expect(findSnap(held, { pos: [0, 1.02, 0], quat: I }, [mount()])).toBeNull();
  });

  it('a whole loose group snaps on by its free bottom node and is re-rooted there', () => {
    const b = builder();
    const tank = b.root('tank-kero-s');
    const eng = b.stack(tank, 'engine-spark', 'bottom');
    const held: SnapGroup = { id: 'g', tree: b.tree, pose: { pos: [0, 0, 0], quat: I }, scale: S };
    const lay = computeLayout(b.tree, getDef);
    // engine bottom node (group frame) placed 3 cm above the mount
    const engBottom = lay[eng].y - 0.75;
    const r = findSnap(held, { pos: [0, 1.03 - engBottom * S, 0], quat: I }, [mount()]);
    expect(r?.kind).toBe('mount');
    expect(r?.plug).toBe(eng);
    expect(r?.piece.rootUid).toBe(eng);
    const pl = computeLayout(r!.piece, getDef);
    expect(pl[tank].y).toBeGreaterThan(pl[eng].y);
    expect(r!.ghosts).toHaveLength(2);
  });
});

describe('findSnap: stack', () => {
  const rocket = () => {
    const b = builder();
    const e = b.root('engine-spark');
    return { tree: b.tree, engine: e };
  };

  it('held bottom -> target top within 12 cm, at any angle, auto-aligned upright', () => {
    const { tree, engine } = rocket();
    const g = group(tree);
    const top = groupToWorld(g, [0, 0.75, 0]);
    // tilted 60 deg, bottom node 8 cm off the engine top
    const pose = poseWithNodeAt(-1.5, [top[0] + 0.08, top[1], top[2]], qX(Math.PI / 3));
    const r = findSnap(single('tank-kero-s'), pose, [g]);
    expect(r?.kind).toBe('stack');
    expect(r?.host).toBe(engine);
    expect(r?.attach).toMatchObject({ kind: 'stack', parentNode: 'top', childNode: 'bottom' });
    // upright on the axis: tank centre right above the engine top
    expect(r!.pose.pos[0]).toBeCloseTo(0, 6);
    expect(r!.pose.pos[1]).toBeCloseTo(top[1] + 1.5 * S, 6);
    const up = rotate(r!.pose.quat, [0, 1, 0]);
    expect(up[1]).toBeCloseTo(1, 6);
    expect(r!.strength).toBeGreaterThan(0);
  });

  it('held top -> target bottom: an engine goes under a tank', () => {
    const b = builder();
    const tank = b.root('tank-kero-s');
    const g = group(b.tree);
    const bottom = groupToWorld(g, [0, -1.5, 0]);
    const r = findSnap(single('engine-spark'), poseWithNodeAt(0.75, [bottom[0], bottom[1] - 0.05, bottom[2]]), [g]);
    expect(r?.kind).toBe('stack');
    expect(r?.host).toBe(tank);
    expect(r?.attach).toMatchObject({ parentNode: 'bottom', childNode: 'top' });
    expect(r!.pose.pos[1]).toBeCloseTo(bottom[1] - 0.75 * S, 6);
  });

  it("keeps the player's yaw, snapped to 45 deg", () => {
    const { tree } = rocket();
    const g = group(tree);
    const top = groupToWorld(g, [0, 0.75, 0]);
    const r = findSnap(single('tank-kero-s'), poseWithNodeAt(-1.5, top, qY(0.9)), [g]);
    expect(r?.attach?.kind === 'stack' && r.attach.yaw).toBeCloseTo(YAW_STEP, 6);
    // and relative to a turned target (turntable)
    const g2 = group(tree, [0, 1, 0], qY(0.5));
    const top2 = groupToWorld(g2, [0, 0.75, 0]);
    const r2 = findSnap(single('tank-kero-s'), poseWithNodeAt(-1.5, top2, qY(0.5)), [g2]);
    expect(r2?.attach?.kind === 'stack' ? r2.attach.yaw ?? 0 : NaN).toBeCloseTo(0, 6);
  });

  it('same-side nodes never match (top to top)', () => {
    const b = builder();
    b.root('tank-kero-s');
    const g = group(b.tree);
    const top = groupToWorld(g, [0, 1.5, 0]);
    // the ion engine only has a top node: held with it on the tank top it must not snap
    expect(findSnap(single('engine-whisper'), poseWithNodeAt(0.45, top), [g])).toBeNull();
  });

  it('the closest node wins', () => {
    const b = builder();
    const tank = b.root('tank-kero-s');
    const g = group(b.tree);
    const top = groupToWorld(g, [0, 1.5, 0]);
    const r = findSnap(single('nose-s'), poseWithNodeAt(-0.8, [top[0], top[1] + 0.02, top[2]]), [g]);
    expect(r?.host).toBe(tank);
    expect(r?.dist).toBeCloseTo(0.02, 6);
  });

  it('a lone flippable part held upside down is turned over to fit', () => {
    const { tree } = rocket();
    const g = group(tree);
    const top = groupToWorld(g, [0, 0.75, 0]);
    // separator upside down: its "top" node is physically at the bottom, on the engine top
    const r = findSnap(single('sep-stack-s'), poseWithNodeAt(0.15, top, qX(Math.PI)), [g]);
    expect(r?.kind).toBe('stack');
    expect(r?.attach).toMatchObject({ parentNode: 'top', childNode: 'top' });
    expect(r?.piece.nodes[r.plug].flipped).toBe(true);
  });

  it('joins loose groups anywhere, not only on the stand', () => {
    const b = builder();
    b.root('tank-kero-s');
    const loose = group(b.tree, [2, 0.3, -1], qY(1.2), 'loose');
    const top = groupToWorld(loose, [0, 1.5, 0]);
    const r = findSnap(single('nose-s'), poseWithNodeAt(-0.8, top), [mount(), loose]);
    expect(r?.target).toBe('loose');
    expect(r?.kind).toBe('stack');
  });

  it('ignores the held group itself', () => {
    const held = single('tank-kero-s', 'self');
    expect(findSnap(held, { pos: [0, 0, 0], quat: I }, [held])).toBeNull();
  });

  it('the payload node inside a fairing only takes payload', () => {
    const b = builder();
    b.root('fairing-m');
    const g = group(b.tree);
    const inner = groupToWorld(g, [0, -2.45, 0]);
    expect(findSnap(single('nose-s'), poseWithNodeAt(-0.8, inner), [g])).toBeNull();
    expect(findSnap(single('sat-small'), poseWithNodeAt(-0.75, inner), [g])?.kind).toBe('stack');
  });
});

describe('findSnap: surface', () => {
  const tankRocket = (quat: Q4 = I) => {
    const b = builder();
    const t = b.root('tank-kero-s');
    return { g: group(b.tree, [0, 1, 0], quat), tank: t };
  };

  it('projects onto the cylinder: angle in 15 deg steps, height in 1 cm steps, flush and facing out', () => {
    const { g, tank } = tankRocket();
    const R = 0.625;
    // fin attach point 4 cm outside the side at 50 deg, 1.23 m above the centre (design)
    const a = (50 * Math.PI) / 180;
    const p = groupToWorld(g, [Math.sin(a) * (R + 0.04 / S), 1.23, Math.cos(a) * (R + 0.04 / S)]);
    const r = findSnap(single('fin'), { pos: p, quat: qY(a) }, [g]);
    expect(r?.kind).toBe('surface');
    expect(r?.host).toBe(tank);
    const at = r!.attach!;
    expect(at.kind).toBe('radial');
    if (at.kind !== 'radial') return;
    expect(at.angle / SURFACE_ANGLE_STEP).toBeCloseTo(Math.round(at.angle / SURFACE_ANGLE_STEP), 6);
    expect(at.angle).toBeCloseTo((45 * Math.PI) / 180, 6);
    expect((at.height * S) / SURFACE_HEIGHT_STEP).toBeCloseTo(Math.round((at.height * S) / SURFACE_HEIGHT_STEP), 6);
    // flush: fin origin on the surface (offset 0), facing out along the normal
    expect(Math.hypot(r!.pose.pos[0], r!.pose.pos[2])).toBeCloseTo(R * S, 6);
    const out = rotate(r!.pose.quat, [0, 0, 1]);
    expect(out[0]).toBeCloseTo(Math.sin(at.angle), 6);
    expect(out[2]).toBeCloseTo(Math.cos(at.angle), 6);
  });

  it('beyond 10 cm nothing happens', () => {
    const { g } = tankRocket();
    const p = groupToWorld(g, [0.625 + (SURFACE_SNAP + 0.01) / S, 0, 0]);
    expect(findSnap(single('fin'), { pos: p, quat: I }, [g])).toBeNull();
  });

  it('symmetry places copies around the axis', () => {
    const { g } = tankRocket(qY(0.3));
    const p = groupToWorld(g, [0, -0.5, 0.625 + 0.5]);
    const r = findSnap(single('fin'), { pos: p, quat: I }, [g], { symmetry: 4 });
    expect(r?.copies).toHaveLength(3);
    expect(r?.ghosts).toHaveLength(4);
    const ys = r!.ghosts.map((x) => x.pose.pos[1]);
    ys.forEach((y) => expect(y).toBeCloseTo(ys[0], 6));
    // all on the surface, 90 deg apart
    const c = groupToWorld(g, [0, 0, 0]);
    const ang = r!.ghosts.map((x) => Math.atan2(x.pose.pos[0] - c[0], x.pose.pos[2] - c[2]));
    expect(Math.abs(Math.cos(ang[1] - ang[0]))).toBeLessThan(1e-6);
  });

  it('side boosters go on the side of any stack part, even an engine', () => {
    const b = builder();
    const e = b.root('engine-spark');
    const g = group(b.tree);
    const off = 0.625 + 0.04;
    const p = groupToWorld(g, [0.625 + off + 0.5, 0, 0]);
    const r = findSnap(single('engine-thumper'), { pos: p, quat: qY(Math.PI / 2) }, [g]);
    expect(r?.kind).toBe('surface');
    expect(r?.host).toBe(e);
  });

  it('a radial separator carries exactly one part at its fixed place', () => {
    const b = builder();
    const t = b.root('tank-kero-m');
    const [sep] = b.radial(t, 'sep-radial', 1, 0, 0);
    const g = group(b.tree);
    const lay = computeLayout(b.tree, getDef);
    const sp = lay[sep];
    const face = groupToWorld(g, [sp.x + Math.sin(sp.rotY) * 0.24, sp.y, sp.z + Math.cos(sp.rotY) * 0.24]);
    const r = findSnap(single('engine-thumper'), { pos: [face[0], face[1], face[2] + 0.665 * S + 0.01], quat: I }, [g], { symmetry: 3 });
    expect(r?.host).toBe(sep);
    expect(r?.copies).toHaveLength(0);
    b.radial(sep, 'engine-thumper', 1);
    const r2 = findSnap(single('engine-thumper'), { pos: [face[0], face[1], face[2] + 0.665 * S + 0.01], quat: I }, [group(b.tree)]);
    expect(r2?.host).not.toBe(sep);
  });
});

describe('validNodes', () => {
  it('lists every free node the held part could plug into', () => {
    const b = builder();
    b.root('tank-kero-s');
    const g = group(b.tree);
    // a tank fits both free nodes of a tank (top and bottom); a nose cone only the top
    expect(validNodes(single('tank-kero-s'), { pos: [5, 5, 5], quat: I }, [g])).toHaveLength(2);
    const nose = validNodes(single('nose-s'), { pos: [5, 5, 5], quat: I }, [g]);
    expect(nose).toHaveLength(1);
    expect(dist(nose[0], groupToWorld(g, [0, 1.5, 0]))).toBeLessThan(1e-9);
    expect(validNodes(single('engine-spark'), { pos: [5, 5, 5], quat: I }, [mount()])).toHaveLength(1);
  });
});

describe('tree surgery', () => {
  it('reroot turns stack joints round and keeps the layout', () => {
    const b = builder();
    const e = b.root('engine-spark');
    const [t, nose] = b.stackUp(e, ['tank-kero-s', 'nose-s']);
    b.tree.nodes[t].attach = { ...(b.tree.nodes[t].attach as { kind: 'stack'; parentNode: string; childNode: string }), yaw: YAW_STEP };
    const before = computeLayout(b.tree, getDef);
    const r = reroot(b.tree, nose);
    expect(r.rootUid).toBe(nose);
    expect(r.nodes[e].parent).toBe(t);
    const after = computeLayout(r, getDef);
    for (const u of [e, t]) {
      expect(after[u].y - after[nose].y).toBeCloseTo(before[u].y - before[nose].y, 9);
      expect(after[u].rotY - after[nose].rotY).toBeCloseTo(before[u].rotY - before[nose].rotY, 9);
    }
    // the original is untouched
    expect(b.tree.rootUid).toBe(e);
  });

  it('graft hangs a piece on a host', () => {
    const b = builder();
    const e = b.root('engine-spark');
    const piece = single('tank-kero-s', 'pp').tree;
    graft(b.tree, piece, e, { kind: 'stack', parentNode: 'top', childNode: 'bottom' });
    expect(b.tree.nodes.pp.parent).toBe(e);
    expect(b.tree.nodes[e].children).toContain('pp');
  });
});
