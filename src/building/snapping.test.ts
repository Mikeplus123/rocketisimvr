import { describe, expect, it } from 'vitest';
import { getDef } from '../parts/catalog';
import { computeLayout } from './layout';
import { findSnap, type SnapQuery, type Vec3 } from './snapping';
import { TreeBuilder } from './treeBuilder';

let n = 0;
function rocket() {
  const b = new TreeBuilder(getDef, () => `u${n++}`);
  const e = b.root('engine-spark');
  const [tank] = b.stackUp(e, ['tank-kero-s']);
  const layout = computeLayout(b.tree, getDef);
  return { tree: b.tree, layout, engine: e, tank };
}

function query(over: Partial<SnapQuery>): SnapQuery {
  const r = rocket();
  return {
    tree: r.tree, layout: r.layout, getDef, held: getDef('tank-kero-s'),
    origin: [0, 0, 10], dir: [0, 0, -1], hit: null, symmetry: 1, scrollAngle: 0, ...over,
  };
}

describe('snapping', () => {
  it('uses the point the crosshair hits on the rocket, not the ray, to pick the node', () => {
    const r = rocket();
    const top = r.layout[r.tank].y + 1.5;
    // looking at the upper part of the tank -> the tank top node
    const hit = { uid: r.tank, point: [0.6, top - 0.4, 0] as Vec3 };
    const s = findSnap({ ...query({}), tree: r.tree, layout: r.layout, hit, held: getDef('nose-s') });
    expect(s?.ok).toBe(true);
    expect(s?.key).toBe(`s:${r.tank}:top`);
  });

  it('keeps the current node until another one is clearly closer (no flicker)', () => {
    const r = rocket();
    const held = getDef('sep-stack-s'); // flippable: fits above and below
    const tankTop = r.layout[r.tank].y + 1.5;
    const engBottom = r.layout[r.engine].y - getDef('engine-spark').height / 2;
    const mid = (tankTop + engBottom) / 2;
    const at = (y: number, prevKey?: string) => findSnap({
      ...query({}), tree: r.tree, layout: r.layout, held,
      hit: { uid: r.tank, point: [0.6, y, 0] }, prev: prevKey ? { key: prevKey } : null,
    });
    const topKey = `s:${r.tank}:top`;
    // just past the middle towards the bottom: without memory it switches...
    const fresh = at(mid - 0.2);
    expect(fresh?.key).not.toBe(topKey);
    // ...but with the top node already chosen it stays
    expect(at(mid - 0.2, topKey)?.key).toBe(topKey);
    // and switches once the aim is clearly elsewhere
    expect(at(engBottom + 0.1, topKey)?.key).not.toBe(topKey);
  });

  it('returns a red preview placement with a reason for an incompatible node', () => {
    const r = rocket();
    const s = findSnap({
      ...query({}), tree: r.tree, layout: r.layout, held: getDef('tank-kero-m'),
      hit: { uid: r.tank, point: [0.6, r.layout[r.tank].y + 1.3, 0] },
    });
    expect(s?.ok).toBe(false);
    expect(s?.reason).toMatch(/adapter/i);
    expect(s?.preview).toBeDefined();
    expect(s!.preview!.y).toBeGreaterThan(r.layout[r.tank].y + 1.5);
  });

  it('keeps the radial angle step until the aim is clearly in the next step', () => {
    const r = rocket();
    const held = getDef('fin');
    const step = Math.PI / 12;
    const hitAt = (a: number) => ({ uid: r.tank, point: [Math.sin(a) * 0.625, r.layout[r.tank].y, Math.cos(a) * 0.625] as Vec3 });
    const first = findSnap({ ...query({}), tree: r.tree, layout: r.layout, held, hit: hitAt(step * 0.45) });
    expect(first?.baseAngle).toBeCloseTo(0, 6);
    const prev = { key: first!.key, baseAngle: first!.baseAngle, height: first!.height };
    // past the half-step boundary, but within the hysteresis band -> same step
    const second = findSnap({ ...query({}), tree: r.tree, layout: r.layout, held, hit: hitAt(step * 0.6), prev });
    expect(second?.baseAngle).toBeCloseTo(0, 6);
    const third = findSnap({ ...query({}), tree: r.tree, layout: r.layout, held, hit: hitAt(step * 0.9), prev });
    expect(third?.baseAngle).toBeCloseTo(step, 6);
  });
});
