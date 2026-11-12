import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../config';
import { getDef } from '../../parts/catalog';
import { TreeBuilder } from '../../building/treeBuilder';
import { computeStats } from '../stats';
import { atmosphere, SEA_LEVEL_PRESSURE } from './atmosphere';
import { orbitElements, predictPath } from './orbit';
import { FlightSim, guidancePitch } from './flightSim';
import { Autopilot, flyToOrbit } from './autopilot';
import { analyzeFlight } from './analysis';

const E = CONFIG.flight.earth;
const DT = CONFIG.flight.dt;
const G0 = CONFIG.physics.g0;

/** Spark + small tank + computer + nose (4040 kg, 3400 kg of fuel). */
function smallRocket(fins = 0) {
  const b = new TreeBuilder(getDef);
  const engine = b.root('engine-spark');
  const [tank] = b.stackUp(engine, ['tank-kero-s', 'computer-basic', 'nose-s']);
  if (fins) b.radial(tank, 'fin', fins, -1.1);
  return b.tree;
}

function twoStage() {
  const b = new TreeBuilder(getDef);
  const hammer = b.root('engine-hammer');
  b.stackUp(hammer, ['tank-kero-m', 'adapter-s-m', 'sep-stack-s', 'engine-spark', 'tank-kero-s', 'computer-basic', 'nose-s']);
  return b.tree;
}

/** The debug sample rocket: kerosene core, two solid boosters, hydrogen upper stage. */
function orbitalRocket() {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-hammer');
  const st = b.stackUp(e, ['tank-kero-m', 'tank-kero-m', 'sep-stack-m', 'engine-frost', 'tank-hydro-m', 'computer-advanced', 'fairing-m']);
  b.radial(st[0], 'fin', 4, -2.0, Math.PI / 4);
  b.radial(st[0], 'sep-radial', 2, 0.6, Math.PI / 2).forEach((sp) => {
    const [th] = b.radial(sp, 'engine-thumper', 1, 0);
    b.stack(th, 'nose-s');
  });
  b.radial(st[4], 'rcs', 4, 2.4, Math.PI / 4);
  b.stack(st[6], 'sat-small');
  return b.tree;
}

/** Tier 1 parts only: solid first stage, two small kerosene stages. */
function tier1Rocket() {
  const b = new TreeBuilder(getDef);
  const e = b.root('engine-thumper');
  b.stackUp(e, ['sep-stack-s', 'engine-spark', 'tank-kero-s', 'tank-kero-s', 'sep-stack-s', 'engine-spark', 'tank-kero-s', 'computer-basic', 'nose-s']);
  b.radial(e, 'fin', 4, -3.4);
  return b.tree;
}

describe('US Standard Atmosphere 1976', () => {
  it('matches the published table', () => {
    const sl = atmosphere(0);
    expect(sl.pressure).toBeCloseTo(101325, 0);
    expect(sl.density).toBeCloseTo(1.225, 3);
    expect(sl.temperature).toBeCloseTo(288.15, 2);
    expect(sl.soundSpeed).toBeCloseTo(340.29, 1);
    // table rows at geometric altitude: m, Pa, kg/m^3
    const rows: Array<[number, number, number]> = [
      [5000, 54048, 0.73643],
      [10000, 26500, 0.41351],
      [20000, 5529.3, 0.08891],
      [30000, 1197.0, 0.01841],
      [50000, 79.779, 0.0010269],
      [80000, 1.0524, 0.000018458],
    ];
    for (const [alt, p, rho] of rows) {
      const a = atmosphere(alt);
      expect(a.pressure / p).toBeCloseTo(1, 2);
      expect(a.density / rho).toBeCloseTo(1, 2);
    }
  });

  it('thins out exponentially above 86 km and ends at 140 km', () => {
    expect(atmosphere(100_000).density / 5.604e-7).toBeCloseTo(1, 3);
    expect(atmosphere(120_000).density).toBeLessThan(atmosphere(100_000).density / 10);
    expect(atmosphere(139_000).density).toBeGreaterThan(0);
    expect(atmosphere(140_000).density).toBe(0);
    expect(atmosphere(400_000).pressure).toBe(0);
  });
});

describe('orbit elements', () => {
  it('describes a circular orbit', () => {
    const r = E.radius + 400_000;
    const v = Math.sqrt(E.mu / r);
    const o = orbitElements(r, 0, 0, v, E.mu, E.radius);
    expect(o.e).toBeLessThan(1e-9);
    expect(o.apoAlt).toBeCloseTo(400_000, 0);
    expect(o.periAlt).toBeCloseTo(400_000, 0);
    // ISS-like orbit: about 92.4 minutes
    expect(o.period / 60).toBeCloseTo(92.4, 0);
    expect(o.bound).toBe(true);
  });

  it('describes an ellipse from its lowest point', () => {
    const rp = E.radius + 200_000;
    const ra = E.radius + 2_000_000;
    const a = (rp + ra) / 2;
    const vp = Math.sqrt(E.mu * (2 / rp - 1 / a));
    const o = orbitElements(0, rp, -vp, 0, E.mu, E.radius);
    expect(o.periAlt).toBeCloseTo(200_000, -1);
    expect(o.apoAlt).toBeCloseTo(2_000_000, -1);
    expect(o.e).toBeCloseTo((ra - rp) / (ra + rp), 9);
    expect(o.timeToApo).toBeCloseTo(o.period / 2, 3);
    const closed = predictPath(o, E.mu, E.radius, 90);
    expect(closed.impact).toBe(false);
    expect(closed.path.length).toBe(182);
  });

  it('predicts an impact for a suborbital arc', () => {
    const r = E.radius + 100_000;
    const o = orbitElements(0, r, -3000, 500, E.mu, E.radius);
    expect(o.periAlt).toBeLessThan(0);
    const p = predictPath(o, E.mu, E.radius, 60);
    expect(p.impact).toBe(true);
    const n = p.path.length;
    expect(Math.hypot(p.path[n - 2], p.path[n - 1])).toBeCloseTo(E.radius, -2);
  });
});

describe('vertical launch in vacuum', () => {
  it('reaches the altitude of the hand calculation', () => {
    const sim = new FlightSim(smallRocket(), getDef, { atmosphere: false, rotation: false });
    sim.launch();
    while (sim.phase === 'flight' && (sim.vVert >= 0 || sim.met < 5) && sim.met < 5000) sim.step(DT);

    // hand calculation: 140 kN, 320 s, 4040 kg -> 640 kg
    const ve = 320 * G0;
    const mdot = 140_000 / ve;
    const tb = 3400 / mdot;
    const tau = 4040 / mdot;
    // constant gravity during the burn (taken a third of the way up, where most of the time is spent)
    const hGuess = 128_000;
    const g = E.mu / (E.radius + hGuess / 3) ** 2;
    const vb = -ve * Math.log(1 - tb / tau) - g * tb;
    const hb = ve * tau * ((1 - tb / tau) * Math.log(1 - tb / tau) + tb / tau) - 0.5 * g * tb * tb;
    // coast: energy conservation with inverse-square gravity
    const rb = E.radius + hb;
    const rApex = 1 / (1 / rb - (vb * vb) / (2 * E.mu));
    const apex = rApex - E.radius;

    expect(tb).toBeCloseTo(76.2, 1);
    expect(hb).toBeGreaterThan(120_000);
    expect(apex).toBeGreaterThan(1_500_000);
    expect(Math.abs(sim.stats.maxAlt - apex) / apex).toBeLessThan(0.01);
    // burn-out speed is the top speed
    expect(Math.abs(sim.stats.maxSpeed - vb) / vb).toBeLessThan(0.005);
  });
});

describe('circular orbit', () => {
  it('stays circular over several orbits at 50 Hz', () => {
    // pure two-body check of the integrator (the Moon would perturb it slightly)
    const sim = new FlightSim(smallRocket(), getDef, { moon: false });
    const r = E.radius + 300_000;
    const v = Math.sqrt(E.mu / r);
    sim.setState(0, r, -v, 0);
    sim.input.throttle = 0;
    const period = sim.orbit.period;
    let min = Infinity;
    let max = -Infinity;
    const steps = Math.round((period * 3) / DT);
    for (let i = 0; i < steps; i++) {
      sim.step(DT);
      min = Math.min(min, sim.altCom);
      max = Math.max(max, sim.altCom);
    }
    expect(sim.phase).toBe('flight');
    expect(max - min).toBeLessThan(1);
    expect(sim.orbit.e).toBeLessThan(1e-6);
    expect(sim.inOrbit).toBe(true);
    // back where it started after three laps
    expect(Math.hypot(sim.x - 0, sim.y - r)).toBeLessThan(500);
  });

  it('stays stable at every time-warp level', () => {
    for (const warp of [4, 50, 1000]) {
      const sim = new FlightSim(smallRocket(), getDef);
      const r = E.radius + 300_000;
      const v = Math.sqrt(E.mu / r);
      sim.setState(0, r, -v, 0);
      sim.input.throttle = 0;
      const frames = Math.round((sim.orbit.period * (warp >= 50 ? 5 : 0.2)) / (warp / 60));
      for (let i = 0; i < frames; i++) expect(sim.advance(1 / 60, warp)).toBe(warp);
      expect(Math.abs(sim.altCom - 300_000)).toBeLessThan(5);
      expect(sim.orbit.e).toBeLessThan(1e-5);
    }
  });

  it('limits time warp while the engines burn or the air is thick', () => {
    const sim = new FlightSim(smallRocket(), getDef);
    expect(sim.allowedWarp(1000)).toBe(1);
    sim.launch();
    for (let i = 0; i < 50; i++) sim.step(DT);
    expect(sim.allowedWarp(1000)).toBe(4);
  });
});

describe('rocket equation', () => {
  const noLosses = { gravity: false, atmosphere: false, rotation: false };

  it('single stage: matches the delta-v the hangar shows', () => {
    const tree = smallRocket();
    const hangar = computeStats(tree, getDef);
    // the hangar rates the first stage at sea level
    const sim = new FlightSim(tree, getDef, { ...noLosses, enginePressure: () => SEA_LEVEL_PRESSURE });
    sim.launch();
    while (sim.burning > 0 || sim.met < 1) sim.step(DT);
    expect(hangar.totalDeltaV).toBeCloseTo(283 * G0 * Math.log(4040 / 640), 3);
    expect(Math.abs(sim.stats.dvUsed / hangar.totalDeltaV - 1)).toBeLessThan(0.002);
    expect(Math.abs(sim.orbitalSpeed / hangar.totalDeltaV - 1)).toBeLessThan(0.002);
  });

  it('two stages: matches the hangar, stage by stage', () => {
    const tree = twoStage();
    const hangar = computeStats(tree, getDef);
    const sim = new FlightSim(tree, getDef, {
      ...noLosses, enginePressure: (s) => (s.stats.stagesFired === 0 ? SEA_LEVEL_PRESSURE : 0),
    });
    sim.launch();
    while (sim.burning > 0 || sim.met < 1) sim.step(DT);
    expect(Math.abs(sim.stats.dvUsed / hangar.stages[0].deltaV - 1)).toBeLessThan(0.002);
    expect(sim.stage()).toBe(true);
    expect(sim.debris).toHaveLength(1);
    sim.step(DT);
    while (sim.burning > 0) sim.step(DT);
    expect(Math.abs(sim.stats.dvUsed / hangar.totalDeltaV - 1)).toBeLessThan(0.002);
    expect(sim.vehicle.mass).toBeCloseTo(hangar.stages[1].dryMass, 0);
  });

  it('boosters + core + upper stage: matches the hangar', () => {
    const tree = orbitalRocket();
    const hangar = computeStats(tree, getDef);
    const sim = new FlightSim(tree, getDef, {
      ...noLosses, enginePressure: (s) => (s.stats.stagesFired === 0 ? SEA_LEVEL_PRESSURE : 0),
    });
    const ap = new Autopilot(sim, { targetApo: Infinity, maxStress: 99 });
    sim.launch();
    while (sim.vehicle.canStillThrust() && sim.met < 2000) {
      ap.update(DT);
      sim.input.throttle = 1;
      sim.input.targetAng = sim.ang;
      sim.step(DT);
    }
    expect(sim.stats.stagesFired).toBe(2);
    expect(sim.debris.length).toBe(3);
    expect(Math.abs(sim.stats.dvUsed / hangar.totalDeltaV - 1)).toBeLessThan(0.005);
  });
});

describe('engines and the launch pad', () => {
  it('starts with the eastward speed of the Earth', () => {
    const sim = new FlightSim(smallRocket(), getDef);
    expect(sim.orbitalSpeed).toBeCloseTo(464.6, 0);
    expect(sim.surfaceSpeed).toBeCloseTo(0, 6);
    expect(sim.alt).toBeCloseTo(0, 6);
  });

  it('is more efficient in thin air', () => {
    const sim = new FlightSim(smallRocket(3), getDef);
    sim.launch();
    sim.step(DT);
    expect(sim.isp).toBeCloseTo(283, 0);
    while (sim.altCom < 40_000 && sim.burning > 0) sim.step(DT);
    expect(sim.isp).toBeGreaterThan(318);
  });

  it('stays on the pad when thrust is below weight', () => {
    const b = new TreeBuilder(getDef);
    const e = b.root('engine-spark');
    b.stackUp(e, ['tank-kero-s', 'tank-kero-s', 'tank-kero-s', 'tank-kero-s', 'computer-basic', 'nose-s']);
    const hangar = computeStats(b.tree, getDef);
    expect(hangar.twr).toBeLessThan(1);
    const sim = new FlightSim(b.tree, getDef);
    sim.ignite();
    for (let i = 0; i < 150; i++) sim.step(DT);
    sim.release();
    for (let i = 0; i < 400; i++) sim.step(DT);
    expect(sim.alt).toBe(0);
    expect(sim.onGround).toBe(true);
    expect(sim.thrust).toBeGreaterThan(100_000);
    expect(sim.events.some((ev) => ev.type === 'no-liftoff')).toBe(true);
    sim.end();
    const d = analyzeFlight(sim, hangar);
    expect(d.title).toBe('NO LIFT-OFF');
  });

  it('is deterministic', () => {
    const run = () => {
      const sim = new FlightSim(orbitalRocket(), getDef);
      const ap = new Autopilot(sim);
      sim.launch();
      for (let i = 0; i < 6000; i++) {
        ap.update(DT);
        sim.step(DT);
      }
      return [sim.x, sim.y, sim.vx, sim.vy, sim.ang, sim.vehicle.mass];
    };
    expect(run()).toEqual(run());
  });
});

describe('failures', () => {
  it('breaks up when turned hard in thick air', () => {
    const tree = orbitalRocket();
    const sim = new FlightSim(tree, getDef);
    sim.launch();
    while (sim.phase === 'flight' && sim.met < 200) {
      // fly straight up, then shove the nose over near Max-Q
      sim.input.pitch = sim.q > 30_000 ? 1 : 0;
      sim.step(DT);
    }
    expect(sim.result?.outcome).toBe('breakup');
    expect(sim.result?.cause).toBe('turn');
    const d = analyzeFlight(sim, computeStats(tree, getDef));
    expect(d.title).toBe('VEHICLE LOST');
    expect(d.tips.length).toBeGreaterThan(0);
  });

  it('flies straight up and comes back down without reaching orbit', () => {
    const tree = smallRocket(3);
    const sim = new FlightSim(tree, getDef);
    sim.launch();
    while (sim.phase === 'flight' && sim.met < 4000) {
      sim.input.throttle = sim.stress > 0.7 ? 0.5 : 1;
      sim.advance(1 / 60, sim.burning ? 4 : 50);
    }
    expect(sim.stats.reachedSpace).toBe(true);
    expect(sim.stats.reachedOrbit).toBe(false);
    expect(sim.phase).toBe('ended');
    const d = analyzeFlight(sim, computeStats(tree, getDef));
    expect(d.why).toContain('straight up');
  });
});

describe('debug autopilot', () => {
  it('guidance goes from straight up to flat', () => {
    expect(guidancePitch(0)).toBe(90);
    expect(guidancePitch(500)).toBe(90);
    expect(guidancePitch(20_000)).toBeGreaterThan(35);
    expect(guidancePitch(20_000)).toBeLessThan(60);
    expect(guidancePitch(80_000)).toBe(0);
  });

  it('flies the sample rocket to orbit', () => {
    const tree = orbitalRocket();
    const sim = new FlightSim(tree, getDef);
    const ap = flyToOrbit(sim);
    expect(ap.phase).toBe('done');
    expect(sim.inOrbit).toBe(true);
    expect(sim.orbit.periAlt).toBeGreaterThan(E.orbitPeriapsis);
    expect(sim.orbit.apoAlt).toBeLessThan(400_000);
    expect(sim.stats.maxStress).toBeLessThan(1);
    expect(sim.stats.maxHeat).toBeLessThan(1);
    // real launchers need about 9.4 km/s from the ground to low orbit
    expect(sim.stats.dvUsed).toBeGreaterThan(8300);
    expect(sim.stats.dvUsed).toBeLessThan(10_000);
    sim.end();
    expect(sim.result?.outcome).toBe('orbit');
    expect(analyzeFlight(sim, computeStats(tree, getDef)).title).toBe('ORBIT ACHIEVED');
  });

  it('reaches orbit with tier 1 parts only', () => {
    const sim = new FlightSim(tier1Rocket(), getDef);
    const ap = flyToOrbit(sim, 4000);
    expect(ap.phase).toBe('done');
    expect(sim.inOrbit).toBe(true);
  });
});
