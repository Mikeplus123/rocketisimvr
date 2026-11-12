/**
 * Development probe (not part of `npm test`): prints how sample rockets fly.
 *   npx vitest run --config scripts/probe.config.ts
 */
import { it } from 'vitest';
import { CONFIG } from '../src/config';
import { getDef } from '../src/parts/catalog';
import { TreeBuilder } from '../src/building/treeBuilder';
import { computeStats } from '../src/sim/stats';
import { FlightSim } from '../src/sim/flight/flightSim';
import { Autopilot } from '../src/sim/flight/autopilot';

export function orbital() {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-hammer');
  const st = b.stackUp(e, ['tank-kero-m', 'tank-kero-m', 'sep-stack-m', 'engine-frost', 'tank-hydro-m', 'computer-advanced', 'fairing-m']);
  b.radial(st[0], 'fin', 4, -2.0, Math.PI / 4);
  const seps = b.radial(st[0], 'sep-radial', 2, 0.6, Math.PI / 2);
  seps.forEach((sp) => {
    const [th] = b.radial(sp, 'engine-thumper', 1, 0);
    b.stack(th, 'nose-s');
  });
  b.radial(st[4], 'rcs', 4, 2.4, Math.PI / 4);
  b.stack(st[6], 'sat-small');
  return b.tree;
}

export function small() {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-spark');
  const [tank] = b.stackUp(e, ['tank-kero-s', 'computer-basic', 'nose-s']);
  b.radial(tank, 'fin', 3, -1.1);
  return b.tree;
}

/** Tier-1 parts only: thumper first stage, two spark stages. */
export function tier1() {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-thumper');
  b.stackUp(e, ['sep-stack-s', 'engine-spark', 'tank-kero-s', 'tank-kero-s', 'sep-stack-s', 'engine-spark', 'tank-kero-s', 'computer-basic', 'nose-s']);
  b.radial(e, 'fin', 4, -3.4);
  return b.tree;
}

function run(name: string, tree: ReturnType<typeof orbital>, mode: 'auto' | 'up' | 'full', log = false, maxStress = 0.7) {
  const stats = computeStats(tree, getDef);
  const sim = new FlightSim(tree, getDef);
  const ap = new Autopilot(sim, { maxStress });
  const dt = CONFIG.flight.dt;
  sim.launch();
  let nextLog = 0;
  while (sim.phase === 'flight' && sim.met < 2500) {
    if (mode === 'auto') {
      ap.update(dt);
      if (ap.phase === 'done') break;
    } else {
      // straight up, staging when empty
      if (sim.burning === 0 && sim.vehicle.hasNextStage) sim.stage();
      if (mode === 'up') sim.input.throttle = sim.stress > 0.75 ? Math.max(0.4, sim.input.throttle - dt) : Math.min(1, sim.input.throttle + dt * 0.3);
    }
    sim.step(dt);
    if (log && sim.met >= nextLog) {
      nextLog += 10;
      console.log(
        `t=${sim.met.toFixed(0).padStart(4)} alt=${(sim.alt / 1000).toFixed(1).padStart(6)}km v=${sim.surfaceSpeed.toFixed(0).padStart(5)} vo=${sim.orbitalSpeed.toFixed(0).padStart(5)} ` +
        `pitch=${sim.pitchDeg.toFixed(0).padStart(3)} pro=${sim.progradeDeg.toFixed(0).padStart(3)} q=${(sim.q / 1000).toFixed(1).padStart(5)}kPa aoa=${((sim.aoa * 180) / Math.PI).toFixed(1)} ` +
        `stress=${sim.stress.toFixed(2)} heat=${sim.heat.toFixed(2)} thr=${sim.throttle.toFixed(2)} twr=${sim.twr.toFixed(2)} m=${(sim.vehicle.mass / 1000).toFixed(1)}t ` +
        `apo=${(sim.orbit.apoAlt / 1000).toFixed(0)} peri=${(sim.orbit.periAlt / 1000).toFixed(0)} ${ap.phase} load=${sim.controlLoad.toFixed(2)}`,
      );
    }
  }
  const s = sim.stats;
  console.log(
    `\n== ${name} [${mode}]  hangar dv=${stats.totalDeltaV.toFixed(0)} twr=${stats.twr.toFixed(2)} margin=${stats.stabilityMargin.toFixed(2)}\n` +
    `   result=${sim.result?.outcome ?? 'running'} ${sim.result?.cause ?? ''} t=${sim.met.toFixed(0)}s inOrbit=${sim.inOrbit} apo=${(sim.orbit.apoAlt / 1000).toFixed(0)}km peri=${(sim.orbit.periAlt / 1000).toFixed(0)}km\n` +
    `   maxAlt=${(s.maxAlt / 1000).toFixed(1)}km maxQ=${(s.maxQ / 1000).toFixed(1)}kPa@${(s.maxQAlt / 1000).toFixed(1)}km maxStress=${s.maxStress.toFixed(2)} maxHeat=${s.maxHeat.toFixed(2)} maxG=${s.maxG.toFixed(1)}\n` +
    `   dvUsed=${s.dvUsed.toFixed(0)} gravLoss=${s.gravityLoss.toFixed(0)} dragLoss=${s.dragLoss.toFixed(0)} steerLoss=${s.steeringLoss.toFixed(0)} fuelLeft=${sim.vehicle.list.filter((p) => p.attached).reduce((a, p) => a + p.fuel, 0).toFixed(0)}kg\n` +
    `   events: ${sim.events.map((e) => `${e.type}@${e.t.toFixed(0)}`).join(' ')}`,
  );
}

it('probe', () => {
  run('orbital sample', orbital(), 'auto', false);
  run('orbital sample no throttle-down', orbital(), 'auto', false, 5);
  run('small sample', small(), 'full');
  run('small sample', small(), 'up');
  run('tier1 three-stage', tier1(), 'auto', true);
});
