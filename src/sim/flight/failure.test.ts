/** The debrief verdicts: every failure kind is recognised and the fix carries numbers for this rocket. */
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../config';
import { getDef, PART_LIST } from '../../parts/catalog';
import { TreeBuilder } from '../../building/treeBuilder';
import type { RocketTree } from '../../building/rocketTree';
import { computeStats } from '../stats';
import { Autopilot, flyToOrbit } from './autopilot';
import { diagnose, type FailureContext } from './failure';
import { FlightSim } from './flightSim';

const DT = CONFIG.flight.dt;
const ctx = (tree: RocketTree, extra: Partial<FailureContext> = {}): FailureContext => ({ hangar: computeStats(tree, getDef), getDef, parts: PART_LIST, ...extra });

function stack(root: string, parts: string[], fins = 0): RocketTree {
  const b = new TreeBuilder(getDef);
  const e = b.root(root);
  const st = b.stackUp(e, parts);
  if (fins) b.radial(st[0], 'fin', fins, -1.1);
  return b.tree;
}

function orbital(): RocketTree {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-hammer');
  const st = b.stackUp(e, ['tank-kero-m', 'tank-kero-m', 'sep-stack-m', 'engine-frost', 'tank-hydro-m', 'capsule']);
  b.radial(st[0], 'fin', 4, -2.0, Math.PI / 4);
  b.radial(st[0], 'sep-radial', 2, 0.6, Math.PI / 2).forEach((sp) => {
    const [th] = b.radial(sp, 'engine-thumper', 1, 0);
    b.stack(th, 'nose-s');
  });
  return b.tree;
}

describe('flight debrief verdicts', () => {
  it('too heavy to lift off: says how much push is missing', () => {
    const tree = stack('engine-spark', ['tank-kero-s', 'tank-kero-s', 'tank-kero-s', 'tank-kero-s', 'computer-basic', 'nose-s']);
    const sim = new FlightSim(tree, getDef);
    sim.ignite();
    for (let i = 0; i < 150; i++) sim.step(DT);
    sim.release();
    for (let i = 0; i < 400; i++) sim.step(DT);
    sim.end();
    const r = diagnose(sim, ctx(tree));
    expect(r.kind).toBe('weak');
    expect(r.fix).toMatch(/\d+ kN/);
    expect(r.fix).toMatch(/take off \d+\.\d t/);
    expect(r.partUid).toBe(tree.rootUid);
  });

  it('broke apart at Max-Q when steered too hard', () => {
    const tree = orbital();
    const sim = new FlightSim(tree, getDef);
    sim.launch();
    while (sim.phase === 'flight' && sim.met < 200) {
      sim.input.pitch = sim.q > 30_000 ? 1 : 0;
      sim.step(DT);
    }
    const r = diagnose(sim, ctx(tree));
    expect(r.kind).toBe('maxq');
    expect(r.why).toContain('degrees away from the airflow');
    expect(r.failT).toBeGreaterThan(10);
  });

  it('out of fuel before orbit: names the missing speed and a tank', () => {
    // a good ascent with a rocket that is simply too small
    const tree = stack('engine-hammer', ['tank-kero-m', 'capsule'], 4);
    const sim = new FlightSim(tree, getDef);
    const ap = new Autopilot(sim);
    sim.launch();
    // the autopilot flies it as well as it can; the flight is called off when it falls back into the air
    while (sim.phase === 'flight' && sim.met < 3000 && !(sim.vVert < 0 && sim.stats.maxAlt > 80_000 && sim.alt < 70_000)) {
      ap.update(DT);
      sim.step(DT);
    }
    expect(sim.inOrbit).toBe(false);
    const r = diagnose(sim, ctx(tree, { corridor: 0.9 }));
    expect(r.kind).toBe('suborbital');
    // a tank when 1-3 tanks are enough, else a whole new stage: always with the missing speed
    expect(r.fix).toMatch(/needs about \d+ m\/s more: add (one|two|three) |about \d+ m\/s short\. Add a stage/);
    expect(r.nasa).toContain('Shepard');
  });

  it('stage not dropped: the fuel that never burned', () => {
    const tree = stack('engine-hammer', ['tank-kero-m', 'sep-stack-m', 'engine-frost', 'tank-hydro-m', 'capsule'], 4);
    const sim = new FlightSim(tree, getDef);
    sim.launch();
    // never press STAGE
    while (sim.phase === 'flight' && sim.met < 2000 && !(sim.vVert < 0 && sim.met > 200 && sim.alt < 30_000)) sim.advance(1 / 60, 10);
    const r = diagnose(sim, ctx(tree));
    expect(r.kind).toBe('deadweight');
    expect(r.what).toMatch(/kg of fuel that never burned/);
  });

  it('hard mode: a part that fell off, an engine without a fuel hose', () => {
    const tree = orbital();
    const sim = new FlightSim(tree, getDef);
    sim.launch();
    for (let i = 0; i < 500; i++) sim.step(DT);
    sim.end();
    expect(diagnose(sim, ctx(tree, { fell: [{ uid: 'x', name: 'Stabilizer Fin' }] })).kind).toBe('fell');
    const sim2 = new FlightSim(tree, getDef);
    sim2.ignite();
    sim2.end();
    const r = diagnose(sim2, ctx(tree, { dry: [{ uid: tree.rootUid!, name: '"Hammer" Kerosene Engine' }] }));
    expect(r.kind).toBe('nohose');
    expect(r.partUid).toBe(tree.rootUid);
  });

  it('crew supplies, battery and the Moon', () => {
    const tree = orbital();
    const sim = new FlightSim(tree, getDef);
    const eq = { seats: 2, supplyDays: 2, solarW: 0, batteryWh: 2000 };
    const mission = { name: 'Station Crew', crew: 2, days: 3 };
    const sup = diagnose(sim, ctx(tree, { suppliesOut: true, equipment: eq, mission }));
    expect(sup.kind).toBe('supplies');
    expect(sup.why).toContain('2 astronauts x 3 days = 6 crew-days');
    expect(sup.fix).toContain('one Supply Ring');
    expect(diagnose(sim, ctx(tree, { batteryOut: true, equipment: eq, mission })).fix).toContain('Solar Panel');
    expect(diagnose(sim, ctx(tree, { moon: { missedBy: 52_000_000 } })).what).toContain('52,000 km');
    expect(diagnose(sim, ctx(tree, { moon: { impactSpeed: 1700 } })).kind).toBe('moonimpact');
  });

  it('success: stars and cause -> effect lines', () => {
    const tree = orbital();
    const sim = new FlightSim(tree, getDef);
    flyToOrbit(sim);
    expect(sim.inOrbit).toBe(true);
    const r = diagnose(sim, ctx(tree, { corridor: 0.93 }));
    expect(r.ok).toBe(true);
    expect(r.stars).toBeGreaterThanOrEqual(2);
    expect(r.lines.length).toBeGreaterThanOrEqual(3);
    expect(r.lines[0]).toContain('->');
  });
});
