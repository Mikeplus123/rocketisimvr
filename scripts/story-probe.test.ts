/**
 * Story balance probe (not part of `npm test`): flies rockets built only from
 * scavengeable parts to orbit with the debug autopilot, then burns everything
 * left prograde to see how much delta-v remains for the trans-lunar injection.
 *   npx vitest run --config scripts/probe.config.ts scripts/story-probe.test.ts
 */
import { it } from 'vitest';
import { CONFIG } from '../src/config';
import { getDef } from '../src/parts/catalog';
import { TreeBuilder } from '../src/building/treeBuilder';
import { computeStats } from '../src/sim/stats';
import { FlightSim } from '../src/sim/flight/flightSim';
import { Autopilot } from '../src/sim/flight/autopilot';


/** A: kerosene core + 2 solids, hydrogen upper stage with the big LH2 tank. */
export function designA() {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-hammer');
  const st = b.stackUp(e, ['tank-kero-m', 'tank-kero-m', 'sep-stack-m', 'engine-frost', 'adapter-m-l', 'tank-hydro-l', 'adapter-m-l', 'capsule']);
  b.radial(st[0], 'fin', 4, -2.0, Math.PI / 4);
  const seps = b.radial(st[0], 'sep-radial', 2, 0.6, Math.PI / 2);
  seps.forEach((sp) => {
    const [th] = b.radial(sp, 'engine-thumper', 1, 0);
    b.stack(th, 'nose-s');
  });
  return b.tree;
}

/** B: all kerosene + 3 solids: Hammer under the big tank, Spark upper stage on a medium tank. */
export function designB() {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-hammer');
  const st = b.stackUp(e, ['adapter-m-l', 'tank-kero-l', 'adapter-m-l', 'sep-stack-m', 'adapter-s-m', 'engine-spark', 'adapter-s-m', 'tank-kero-m', 'capsule']);
  b.radial(st[1], 'fin', 4, -3.2, Math.PI / 4);
  const seps = b.radial(st[1], 'sep-radial', 3, 0.0, 0);
  seps.forEach((sp) => {
    const [th] = b.radial(sp, 'engine-thumper', 1, 0);
    b.stack(th, 'nose-s');
  });
  return b.tree;
}

function fly(name: string, tree: ReturnType<typeof designA>): void {
  const stats = computeStats(tree, getDef);
  const counts: Record<string, number> = {};
  for (const n of Object.values(tree.nodes)) counts[n.defId] = (counts[n.defId] ?? 0) + 1;
  const sim = new FlightSim(tree, getDef);
  const ap = new Autopilot(sim);
  const dt = CONFIG.flight.dt;
  sim.launch();
  while (sim.phase === 'flight' && sim.met < 2500) {
    ap.update(dt);
    if (ap.phase === 'done') break;
    sim.step(dt);
  }
  console.log(`   ${name}: result=${sim.result?.outcome ?? 'running'} ${sim.result?.cause ?? ''} t=${sim.met.toFixed(0)} apo=${(sim.orbit.apoAlt / 1000).toFixed(0)} peri=${(sim.orbit.periAlt / 1000).toFixed(0)} ap=${ap.phase} events=${sim.events.map((e) => e.type).join(',')}`);
  console.log(`   stages: ${stats.stages.map((st) => `${st.deltaV.toFixed(0)}`).join(' / ')} warnings=${stats.warnings.map((w) => w.id).join(',')}`);
  const vBefore = sim.orbitalSpeed;
  const inOrbit = sim.inOrbit;
  // burn the rest prograde (staging when empty)
  sim.progradeAllowed = true;
  sim.input.sas = 'prograde';
  sim.input.targetAng = null;
  sim.input.throttle = 1;
  const t0 = sim.met;
  if (sim.burning === 0) sim.vehicle.ignite({ liquid: true, solid: false });
  while (sim.phase === 'flight' && sim.met - t0 < 3000) {
    if (sim.burning === 0 && sim.vehicle.hasNextStage) sim.stage();
    sim.step(dt);
    if (sim.burning === 0 && !sim.vehicle.hasNextStage && sim.met - t0 > 5) break;
  }
  console.log(
    `== ${name}: hangar dv=${stats.totalDeltaV.toFixed(0)} twr=${stats.twr.toFixed(2)} stable=${stats.stable} ` +
    `orbit=${inOrbit} left after orbit ~${(sim.orbitalSpeed - vBefore).toFixed(0)} m/s (TLI needs ~3100)\n   parts ${JSON.stringify(counts)}`,
  );
}

/** A2: like A but two medium hydrogen tanks on the Frost (no adapters). */
export function designA2() {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-hammer');
  const st = b.stackUp(e, ['tank-kero-m', 'tank-kero-m', 'sep-stack-m', 'engine-frost', 'tank-hydro-m', 'tank-hydro-m', 'capsule']);
  b.radial(st[0], 'fin', 4, -2.0, Math.PI / 4);
  const seps = b.radial(st[0], 'sep-radial', 2, 0.6, Math.PI / 2);
  seps.forEach((sp) => {
    const [th] = b.radial(sp, 'engine-thumper', 1, 0);
    b.stack(th, 'nose-s');
  });
  return b.tree;
}

/** B2: kerosene: Hammer + big tank (+3 solids), upper stage Hammer-free: Spark on 2 small tanks. */
export function designB2() {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-hammer');
  const st = b.stackUp(e, ['tank-kero-m', 'tank-kero-m', 'sep-stack-m', 'adapter-s-m', 'sep-stack-s', 'engine-spark', 'tank-kero-s', 'tank-kero-s', 'adapter-s-m', 'capsule']);
  b.radial(st[0], 'fin', 4, -2.0, Math.PI / 4);
  const seps = b.radial(st[0], 'sep-radial', 3, 0.6, 0);
  seps.forEach((sp) => {
    const [th] = b.radial(sp, 'engine-thumper', 1, 0);
    b.stack(th, 'nose-s');
  });
  return b.tree;
}

/** A3: A with three solids. */
export function designA3() {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-hammer');
  const st = b.stackUp(e, ['tank-kero-m', 'tank-kero-m', 'sep-stack-m', 'engine-frost', 'adapter-m-l', 'tank-hydro-l', 'adapter-m-l', 'capsule']);
  b.radial(st[0], 'fin', 4, -2.0, Math.PI / 4);
  const seps = b.radial(st[0], 'sep-radial', 3, 0.6, 0);
  seps.forEach((sp) => {
    const [th] = b.radial(sp, 'engine-thumper', 1, 0);
    b.stack(th, 'nose-s');
  });
  return b.tree;
}

/** A5: kerosene core + 3 solids, Frost on two medium LH2 tanks. */
export function designA5() {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-hammer');
  const st = b.stackUp(e, ['tank-kero-m', 'tank-kero-m', 'sep-stack-m', 'engine-frost', 'tank-hydro-m', 'tank-hydro-m', 'capsule']);
  b.radial(st[0], 'fin', 4, -2.0, Math.PI / 4);
  const seps = b.radial(st[0], 'sep-radial', 3, 0.6, 0);
  seps.forEach((sp) => {
    const [th] = b.radial(sp, 'engine-thumper', 1, 0);
    b.stack(th, 'nose-s');
  });
  return b.tree;
}

/** C: big kerosene core (Hammer + L tank) + 3 solids, Frost on two LH2 tanks. */
export function designC() {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-hammer');
  const st = b.stackUp(e, ['adapter-m-l', 'tank-kero-l', 'adapter-m-l', 'sep-stack-m', 'engine-frost', 'tank-hydro-m', 'tank-hydro-m', 'capsule']);
  b.radial(st[1], 'fin', 4, -3.2, Math.PI / 4);
  const seps = b.radial(st[1], 'sep-radial', 3, 0.5, 0);
  seps.forEach((sp) => {
    const [th] = b.radial(sp, 'engine-thumper', 1, 0);
    b.stack(th, 'nose-s');
  });
  return b.tree;
}

/** C variant: a single LH2 tank upper stage (lighter, less range). */
export function designF() {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-hammer');
  const st = b.stackUp(e, ['adapter-m-l', 'tank-kero-l', 'adapter-m-l', 'sep-stack-m', 'engine-frost', 'tank-hydro-m', 'capsule']);
  b.radial(st[1], 'fin', 4, -3.2, Math.PI / 4);
  const seps = b.radial(st[1], 'sep-radial', 3, 0.5, 0);
  seps.forEach((sp) => {
    const [th] = b.radial(sp, 'engine-thumper', 1, 0);
    b.stack(th, 'nose-s');
  });
  return b.tree;
}

/** G: no solids: Hammer + L tank core + a kerosene-M second tank stack; Frost upper on 2 LH2. */
export function designG() {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-hammer');
  const st = b.stackUp(e, ['tank-kero-m', 'tank-kero-m', 'adapter-m-l', 'tank-kero-l', 'adapter-m-l', 'sep-stack-m', 'engine-frost', 'tank-hydro-m', 'tank-hydro-m', 'capsule']);
  b.radial(st[0], 'fin', 4, -2.0, Math.PI / 4);
  return b.tree;
}

it('story designs', () => {
  fly('F single LH2 upper', designF());
  fly('G no solids', designG());
  fly('A5 three solids, 2x LH2', designA5());
  fly('C big kerosene core', designC());
  fly('A3 three solids', designA3());
  fly('A hydrogen upper', designA());
  fly('A2 two LH2 tanks', designA2());
  fly('B kerosene + solids', designB());
  fly('B2 kerosene spark upper', designB2());
});
