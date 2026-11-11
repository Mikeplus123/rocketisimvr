import { describe, expect, it } from 'vitest';
import { CONFIG, startingBudget } from '../config';
import { getDef } from '../parts/catalog';
import { TreeBuilder } from '../building/treeBuilder';
import { computeLayout } from '../building/layout';
import { removeSubtree } from '../building/rocketTree';
import { analyzeStructure } from './staging';
import { computeStats, tsiolkovsky } from './stats';

const G = 9.81;
const d = (id: string) => getDef(id);
const wet = (id: string) => d(id).dryMass + (d(id).tank?.fuelMass ?? 0);

/** Spark + small tank + computer + nose: the reference suborbital rocket. */
function smallRocket() {
  const b = new TreeBuilder(getDef);
  const engine = b.root('engine-spark');
  const [tank, computer, nose] = b.stackUp(engine, ['tank-kero-s', 'computer-basic', 'nose-s']);
  return { b, engine, tank, computer, nose };
}

describe('tsiolkovsky', () => {
  it('matches a hand calculation', () => {
    // 300 s, mass ratio e  ->  300 * 9.81 * 1 = 2943 m/s
    expect(tsiolkovsky(300, Math.E * 1000, 1000)).toBeCloseTo(2943, 6);
    expect(tsiolkovsky(300, 1000, 1000)).toBe(0);
  });
});

describe('single stage rocket', () => {
  const { b } = smallRocket();
  const s = computeStats(b.tree, getDef);

  it('adds up mass and cost', () => {
    // 220 + (320 + 3400) + 55 + 45 = 4040 kg
    expect(s.totalMass).toBe(4040);
    expect(s.dryMass).toBe(640);
    expect(s.cost).toBe(1600 + 500 + 600 + 150);
  });

  it('computes delta-v with sea-level Isp', () => {
    // 283 s * 9.81 * ln(4040 / 640) = 2776.23 * 1.84253 = 5115 m/s
    expect(s.stages).toHaveLength(1);
    expect(s.stages[0].seaLevel).toBe(true);
    expect(s.totalDeltaV).toBeCloseTo(283 * G * Math.log(4040 / 640), 3);
    expect(s.totalDeltaV).toBeGreaterThan(5110);
    expect(s.totalDeltaV).toBeLessThan(5120);
  });

  it('computes lift-off TWR and burn time', () => {
    // 125 kN / (4040 kg * 9.81) = 3.154
    expect(s.twr).toBeCloseTo(125000 / (4040 * G), 6);
    expect(s.twr).toBeCloseTo(3.154, 2);
    // mdot = 125000 / (283 * 9.81) = 45.02 kg/s  ->  3400 / 45.02 = 75.5 s
    expect(s.stages[0].burnTime).toBeCloseTo(75.5, 1);
  });

  it('reaches space but not orbit', () => {
    expect(s.reach).toBe('space');
  });

  it('fits the Normal and Hard budgets', () => {
    expect(s.cost).toBeLessThanOrEqual(startingBudget('hard'));
    expect(startingBudget('normal')).toBeGreaterThan(startingBudget('hard'));
    expect(startingBudget('sandbox')).toBe(Infinity);
  });
});

describe('two stage rocket', () => {
  const b = new TreeBuilder(getDef);
  const hammer = b.root('engine-hammer');
  const ids = b.stackUp(hammer, [
    'tank-kero-m', 'adapter-s-m', 'sep-stack-s', 'engine-spark', 'tank-kero-s', 'computer-basic', 'nose-s',
  ]);
  const s = computeStats(b.tree, getDef);
  const upper = 4040;
  const lower = 1100 + wet('tank-kero-m') + 90 + 40; // engine + tank + adapter + separator

  it('detects two stages from the separator', () => {
    expect(s.structure.events).toHaveLength(1);
    expect(s.structure.events[0].jettison.sort()).toEqual([hammer, ids[0], ids[1], ids[2]].sort());
    expect(s.stages).toHaveLength(2);
    expect(s.stages[0].engineUids).toEqual([hammer]);
    expect(s.stages[1].engineUids).toEqual([ids[3]]);
  });

  it('carries the upper stage as payload of the first', () => {
    // Stage 1: 292 s (sea level), 29670 kg -> 7170 kg  => ~4068 m/s
    const m0 = lower + upper;
    expect(m0).toBe(29670);
    const dv1 = 292 * G * Math.log(m0 / (m0 - 22500));
    expect(s.stages[0].deltaV).toBeCloseTo(dv1, 3);
    expect(dv1).toBeGreaterThan(4060);
    expect(dv1).toBeLessThan(4075);
    expect(s.stages[0].wetMass).toBeCloseTo(m0, 6);
  });

  it('uses vacuum Isp for the upper stage', () => {
    // Stage 2: 320 s (vacuum), 4040 kg -> 640 kg  => ~5784 m/s
    const dv2 = 320 * G * Math.log(4040 / 640);
    expect(s.stages[1].seaLevel).toBe(false);
    expect(s.stages[1].deltaV).toBeCloseTo(dv2, 3);
    expect(s.stages[1].wetMass).toBeCloseTo(upper, 6);
    expect(s.totalDeltaV).toBeCloseTo(s.stages[0].deltaV + dv2, 6);
    expect(s.reach).toBe('orbit');
  });

  it('flips the adapter automatically when hung under a wider part', () => {
    const b2 = new TreeBuilder(getDef);
    const tank = b2.root('tank-kero-l');
    const ad = b2.stack(tank, 'adapter-m-l', 'bottom');
    expect(b2.tree.nodes[ad].flipped).toBe(true);
    const eng = b2.stack(ad, 'engine-hammer', 'bottom');
    const layout = computeLayout(b2.tree, getDef);
    expect(layout[ad].y).toBeCloseTo(-4 - 0.75, 6);
    expect(layout[eng].y).toBeCloseTo(-4 - 1.5 - 1.3, 6);
  });
});

describe('parallel boosters', () => {
  const b = new TreeBuilder(getDef);
  const hammer = b.root('engine-hammer');
  const [t1, , , ] = b.stackUp(hammer, ['tank-kero-m', 'tank-kero-m', 'computer-advanced', 'nose-m']);
  const seps = b.radial(t1, 'sep-radial', 2, 0);
  const boosters = seps.map((sp) => b.radial(sp, 'engine-thumper', 1, 0)[0]);
  const s = computeStats(b.tree, getDef);

  it('burns boosters and core together, then the core alone', () => {
    expect(s.structure.events).toHaveLength(1);
    expect(s.structure.events[0].separators.sort()).toEqual([...seps].sort());
    expect(s.stages).toHaveLength(2);
    expect(s.stages[0].engineUids.sort()).toEqual([hammer, ...boosters].sort());

    const core = 1100 + 2 * wet('tank-kero-m') + 140 + 160;
    const side = 2 * (35 + wet('engine-thumper'));
    const m0 = core + side;
    const mdotB = (2 * 620000) / (240 * G);
    const mdotC = 1150000 / (292 * G);
    const tB = (2 * 16500) / mdotB; // ~62.7 s
    expect(tB).toBeGreaterThan(62);
    expect(tB).toBeLessThan(63.5);
    const m1 = m0 - (mdotB + mdotC) * tB;
    const dvA = ((2 * 620000 + 1150000) / (mdotB + mdotC)) * Math.log(m0 / m1);
    expect(s.stages[0].burnTime).toBeCloseTo(tB, 4);
    expect(s.stages[0].deltaV).toBeCloseTo(dvA, 3);

    // After dropping 2 x (separator + empty casing) the core finishes in vacuum.
    const m2 = m1 - 2 * (35 + 1900);
    const left = 45000 - mdotC * tB;
    const dvB = 314 * G * Math.log(m2 / (m2 - left));
    expect(s.stages[1].deltaV).toBeCloseTo(dvB, 3);
    expect(s.twr).toBeCloseTo((2 * 620000 + 1150000) / (m0 * G), 6);
  });
});

describe('warnings', () => {
  const ids = (s: ReturnType<typeof computeStats>) => s.warnings.map((w) => w.id);

  it('flags a rocket with no engine and no computer', () => {
    const b = new TreeBuilder(getDef);
    b.stackUp(b.root('tank-kero-s'), ['nose-s']);
    const s = computeStats(b.tree, getDef);
    expect(ids(s)).toContain('no-engine');
    expect(ids(s)).toContain('no-computer');
    expect(ids(s)).toContain('tank-no-engine');
    expect(s.totalDeltaV).toBe(0);
  });

  it('flags a fuel type mismatch', () => {
    const b = new TreeBuilder(getDef);
    b.stackUp(b.root('engine-frost'), ['tank-kero-m', 'computer-advanced']);
    const s = computeStats(b.tree, getDef);
    expect(ids(s)).toContain('engine-no-fuel');
    expect(ids(s)).toContain('tank-no-engine');
    expect(s.totalDeltaV).toBe(0);
  });

  it('flags a rocket too heavy to lift off', () => {
    const b = new TreeBuilder(getDef);
    b.stackUp(b.root('engine-spark'), ['adapter-s-m', 'tank-kero-m', 'computer-advanced']);
    const s = computeStats(b.tree, getDef);
    // 125 kN against ~24.8 t
    expect(s.twr).toBeLessThan(1);
    expect(ids(s)).toContain('low-twr');
  });

  it('a complete small rocket has no errors once it has fins', () => {
    const { b, tank } = smallRocket();
    const bare = computeStats(b.tree, getDef);
    expect(bare.stable).toBe(false); // nose cone pulls the drag centre forward
    expect(ids(bare)).toContain('unstable');
    b.radial(tank, 'fin', 3, -1.3);
    const s = computeStats(b.tree, getDef);
    expect(s.stable).toBe(true);
    expect(s.copY).toBeLessThan(s.comY);
    expect(s.warnings.filter((w) => w.severity === 'error')).toHaveLength(0);
  });
});

describe('structure analysis', () => {
  it('keeps the side of the separator that holds the computer', () => {
    // Computer at the bottom, satellite released from the top.
    const b = new TreeBuilder(getDef);
    const engine = b.root('engine-spark');
    const [, , sep, sat] = b.stackUp(engine, ['tank-kero-s', 'computer-basic', 'sep-stack-s', 'sat-small']);
    const layout = computeLayout(b.tree, getDef);
    const st = analyzeStructure(b.tree, getDef, layout);
    expect(st.events[0].jettison.sort()).toEqual([sep, sat].sort());
    // The payload must still be on board for the whole burn.
    const s = computeStats(b.tree, getDef);
    expect(s.stages).toHaveLength(1);
    expect(s.stages[0].wetMass).toBe(s.totalMass);
  });

  it('removing a part removes everything attached to it', () => {
    const { b, tank } = smallRocket();
    const removed = removeSubtree(b.tree, tank);
    expect(removed).toHaveLength(3);
    expect(Object.keys(b.tree.nodes)).toHaveLength(1);
  });
});

describe('design space', () => {
  it('has a range bar that covers every target', () => {
    const max = CONFIG.physics.rangeBarMax;
    for (const t of CONFIG.physics.targets) expect(t.dv).toBeLessThan(max);
  });

  it('a three-stage hydrogen rocket can reach the Moon target', () => {
    const b = new TreeBuilder(getDef);
    const hammer1 = b.root('engine-hammer');
    const stack = b.stackUp(hammer1, [
      'adapter-m-l', 'tank-kero-l', 'adapter-m-l', 'sep-stack-m',
      'engine-hammer', 'tank-kero-m', 'tank-kero-m', 'sep-stack-m',
      'engine-frost', 'tank-hydro-m', 'computer-advanced', 'fairing-m',
    ]);
    const seps = b.radial(stack[1], 'sep-radial', 4, 0);
    seps.forEach((sp) => b.radial(sp, 'engine-thumper', 1, 0));
    const s = computeStats(b.tree, getDef);
    expect(s.twr).toBeGreaterThan(1.2);
    expect(s.totalDeltaV).toBeGreaterThan(12500);
    expect(s.height).toBeLessThan(CONFIG.elevator.maxHeight);
  });
});
