/**
 * Earth + Moon gravity: a trans-lunar injection from a low parking orbit,
 * timed so the Moon is waiting at the far end, reaches the Moon's vicinity.
 */
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../config';
import { getDef } from '../../parts/catalog';
import { TreeBuilder } from '../../building/treeBuilder';
import { FlightSim, moonPosition } from './flightSim';

const E = CONFIG.flight.earth;
const M = CONFIG.flight.moon;

function capsuleOnly() {
  let n = 0;
  const b = new TreeBuilder(getDef, () => `u${n++}`);
  b.root('capsule');
  return b.tree;
}

/** Parking orbit + a prograde TLI kick at the angle that meets the Moon. */
function tliSim(extraLead = 0): FlightSim {
  const sim = new FlightSim(capsuleOnly(), getDef, { atmosphere: false });
  const r0 = E.radius + 200_000;
  // Hohmann-like transfer out to the Moon's distance
  const a = (r0 + M.distance) / 2;
  const vPeri = Math.sqrt(E.mu * (2 / r0 - 1 / a));
  const tTransfer = Math.PI * Math.sqrt(a ** 3 / E.mu);
  // the Moon must arrive where the transfer reaches apoapsis (opposite the burn point)
  const [mx, my] = moonPosition(tTransfer);
  const arrive = Math.atan2(my, mx);
  const burn = arrive + Math.PI + extraLead;
  // slightly less than escape-to-apoapsis: let the Moon's pull finish the job
  const v = vPeri * 0.9995;
  sim.setState(r0 * Math.cos(burn), r0 * Math.sin(burn), -v * Math.sin(burn), v * Math.cos(burn));
  sim.input.throttle = 0;
  return sim;
}

describe('Earth-Moon physics', () => {
  it('the Moon moves on its orbit', () => {
    const [x0, y0] = moonPosition(0);
    const [x1, y1] = moonPosition(M.period / 4);
    expect(Math.hypot(x0, y0)).toBeCloseTo(M.distance, -3);
    // a quarter month later it is 90 degrees further round
    expect(Math.abs(x0 * x1 + y0 * y1) / M.distance ** 2).toBeLessThan(1e-6);
  });

  it('the prediction finds a close lunar approach after a TLI burn', () => {
    const sim = tliSim();
    const p = sim.predictMoon(7);
    expect(p.minDist).toBeLessThan(CONFIG.story.transmitRange);
    expect(p.tMin / 86400).toBeGreaterThan(2);
    expect(p.tMin / 86400).toBeLessThan(7);
  });

  it('flying the coast with time warp reaches the Moon vicinity', () => {
    const sim = tliSim();
    let min = Infinity;
    // coast up to 7 days at high warp (the sim picks its own sub-steps)
    for (let i = 0; i < 20000 && sim.time < 7 * 86400; i++) {
      sim.advance(1, 50000);
      min = Math.min(min, sim.moonDistance);
      if (sim.phase === 'ended') break;
    }
    expect(min).toBeLessThan(CONFIG.story.transmitRange);
    expect(min).toBeGreaterThan(M.radius);
  });

  it('the same burn a few degrees off misses by far', () => {
    const sim = tliSim(0.25);
    expect(sim.predictMoon(7).minDist).toBeGreaterThan(CONFIG.story.transmitRange);
  });
});
