/**
 * Physics validation against NASA references (src/sim/nasaData.ts). Each row compares
 * a value measured in the game's flight simulation (or computed from the constants the
 * simulation uses) with the NASA reference. The same rows are the table in docs/PHYSICS.md:
 *   npx vitest run src/sim/nasaValidation.test.ts   (prints the markdown rows)
 */
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../config';
import { getDef } from '../parts/catalog';
import { TreeBuilder } from '../building/treeBuilder';
import { atmosphere, SEA_LEVEL_PRESSURE } from './flight/atmosphere';
import { FlightSim, moonPosition } from './flight/flightSim';
import { APOLLO11, CREW_DAY_KG, NASA_EARTH, NASA_MOON, STANDARD_G0, USSA76_DENSITY } from './nasaData';

const E = CONFIG.flight.earth;
const M = CONFIG.flight.moon;
const DT = CONFIG.flight.dt;

interface Row {
  quantity: string;
  game: number;
  ref: number;
  unit: string;
  source: string;
  /** Allowed error (%). */
  tol: number;
}

function capsule() {
  const b = new TreeBuilder(getDef);
  b.root('capsule');
  return b.tree;
}

/** Spark + small tank + computer + nose (4040 kg at lift-off, 640 kg empty). */
function smallRocket() {
  const b = new TreeBuilder(getDef);
  const engine = b.root('engine-spark');
  b.stackUp(engine, ['tank-kero-s', 'computer-basic', 'nose-s']);
  return b.tree;
}

/** Fly one lap of a circular orbit in the simulation; returns the speed it needs and the measured period. */
function flyCircle(alt: number): { speed: number; period: number; wobble: number } {
  const sim = new FlightSim(capsule(), getDef, { moon: false, atmosphere: false });
  const r = E.radius + alt;
  const v = Math.sqrt(E.mu / r);
  sim.setState(r, 0, 0, v);
  sim.input.throttle = 0;
  let turned = 0;
  let last = 0;
  let min = Infinity;
  let max = -Infinity;
  let t = 0;
  while (turned < Math.PI * 2 && t < 20000) {
    sim.step(DT);
    t += DT;
    const a = Math.atan2(sim.y, sim.x);
    let d = a - last;
    if (d < -Math.PI) d += Math.PI * 2;
    last = a;
    turned += d;
    const rr = Math.hypot(sim.x, sim.y);
    min = Math.min(min, rr);
    max = Math.max(max, rr);
    if (turned >= Math.PI * 2) t -= ((turned - Math.PI * 2) / d) * DT;
  }
  return { speed: sim.orbitalSpeed, period: t, wobble: max - min };
}

/** Apollo-type fast transfer: leave a 185 km parking orbit and coast to the Moon; hours to the closest approach. */
function coastToMoon(apogee: number): { hours: number; miss: number } {
  const r0 = E.radius + APOLLO11.parkingAlt;
  const a = (r0 + apogee) / 2;
  const v = Math.sqrt(E.mu * (2 / r0 - 1 / a));
  let best = { hours: 0, miss: Infinity };
  const tryAngle = (burn: number) => {
    const sim = new FlightSim(capsule(), getDef, { atmosphere: false });
    sim.setState(r0 * Math.cos(burn), r0 * Math.sin(burn), -v * Math.sin(burn), v * Math.cos(burn));
    sim.input.throttle = 0;
    const p = sim.predictMoon(6);
    if (p.minDist < best.miss) best = { hours: (p.tMin - sim.time) / 3600, miss: p.minDist };
    return p.minDist;
  };
  // the burn point must lead the Moon so that both arrive together: scan, then refine
  const [mx, my] = moonPosition(0);
  const moon0 = Math.atan2(my, mx);
  let at = 0;
  let lo = Infinity;
  for (let i = 0; i < 72; i++) {
    const ang = moon0 + (i / 72) * Math.PI * 2;
    const d = tryAngle(ang);
    if (d < lo) {
      lo = d;
      at = ang;
    }
  }
  for (let span = 0.04; span > 1e-4; span /= 3) {
    for (const s of [-span, span]) {
      const d = tryAngle(at + s);
      if (d < lo) {
        lo = d;
        at += s;
      }
    }
  }
  return best;
}

const rows: Row[] = [];
const add = (quantity: string, game: number, ref: number, unit: string, source: string, tol: number) => rows.push({ quantity, game, ref, unit, source, tol });

// ---- constants the simulation runs on
add('Earth GM', E.mu, NASA_EARTH.mu, 'm^3/s^2', 'Earth Fact Sheet', 0.01);
add('Earth mean radius', E.radius / 1000, NASA_EARTH.radius / 1000, 'km', 'Earth Fact Sheet', 0.001);
add('Surface gravity GM/R^2', E.mu / E.radius ** 2, NASA_EARTH.gravity, 'm/s^2', 'Earth Fact Sheet', 0.05);
add('Escape velocity at the surface', Math.sqrt((2 * E.mu) / E.radius), NASA_EARTH.escapeVelocity, 'm/s', 'Earth Fact Sheet', 0.05);
add('Moon GM', M.mu, NASA_MOON.mu, 'm^3/s^2', 'Moon Fact Sheet', 0.2);
add('Moon radius', M.radius / 1000, NASA_MOON.radius / 1000, 'km', 'Moon Fact Sheet', 0.001);
add('Moon surface gravity', M.mu / M.radius ** 2, NASA_MOON.gravity, 'm/s^2', 'Moon Fact Sheet', 0.5);
add('Moon distance', M.distance / 1000, NASA_MOON.distance / 1000, 'km', 'Moon Fact Sheet', 0.001);
add('Moon orbit period', M.period / 86400, NASA_MOON.period / 86400, 'days', 'Moon Fact Sheet', 0.001);

// ---- measured in the flight simulation
for (const alt of [200_000, 400_000]) {
  const c = flyCircle(alt);
  const r = NASA_EARTH.radius + alt;
  add(`Circular orbit speed at ${alt / 1000} km`, c.speed, Math.sqrt(NASA_EARTH.mu / r), 'm/s', 'v = sqrt(GM/r), Earth Fact Sheet GM and radius', 0.05);
  add(`Orbit period at ${alt / 1000} km (one lap flown at 50 Hz)`, c.period / 60, (2 * Math.PI * Math.sqrt(r ** 3 / NASA_EARTH.mu)) / 60, 'min', 'T = 2 pi sqrt(r^3/GM), Earth Fact Sheet', 0.05);
}
{
  const [x0, y0] = moonPosition(0);
  const [x1, y1] = moonPosition(3600);
  add('Moon orbital speed', Math.hypot(x1 - x0, y1 - y0) / 3600, NASA_MOON.orbitalVelocity, 'm/s', 'Moon Fact Sheet (mean orbital velocity)', 0.3);
}
{
  const sim = new FlightSim(smallRocket(), getDef);
  add('Eastward speed on the pad (Earth rotation boost)', sim.orbitalSpeed, (2 * Math.PI * NASA_EARTH.equatorialRadius) / NASA_EARTH.siderealDay, 'm/s', '2 pi R_eq / sidereal day, Earth Fact Sheet', 0.2);
}
{
  // rocket equation: burn the whole tank with gravity and air switched off
  const sim = new FlightSim(smallRocket(), getDef, { gravity: false, atmosphere: false, rotation: false, enginePressure: () => SEA_LEVEL_PRESSURE });
  sim.launch();
  while (sim.burning > 0 || sim.met < 1) sim.step(DT);
  add('Rocket equation: 283 s engine, 4040 kg -> 640 kg', sim.orbitalSpeed, 283 * STANDARD_G0 * Math.log(4040 / 640), 'm/s', 'Tsiolkovsky dv = Isp g0 ln(m0/m1), g0 = 9.80665 (not NASA: ISO standard gravity)', 0.3);
}
for (const [alt, rho] of USSA76_DENSITY) add(`Air density at ${alt / 1000} km`, atmosphere(alt).density, rho, 'kg/m^3', 'U.S. Standard Atmosphere 1976, Table 1', alt >= 80_000 ? 1 : 0.1);
{
  // Hohmann (minimum energy) transfer and an Apollo-type fast transfer, both flown with Earth + Moon gravity
  // minimum energy, Earth gravity only: coast from 185 km up to the Moon's distance (time to the highest point)
  const r0 = NASA_EARTH.radius + APOLLO11.parkingAlt;
  const rg = E.radius + APOLLO11.parkingAlt;
  const sim = new FlightSim(capsule(), getDef, { atmosphere: false, moon: false });
  sim.setState(rg, 0, 0, Math.sqrt(E.mu * (2 / rg - 2 / (rg + M.distance))));
  sim.input.throttle = 0;
  let top = 0;
  let tTop = 0;
  while (sim.time < 7 * 86400) {
    sim.advance(1, 1000);
    const r = Math.hypot(sim.x, sim.y);
    if (r < top) break;
    top = r;
    tTop = sim.time;
  }
  add('Trans-lunar coast, minimum energy, Earth gravity only (185 km to the Moon distance)', tTop / 86400, (Math.PI * Math.sqrt(((r0 + NASA_MOON.distance) / 2) ** 3 / NASA_EARTH.mu)) / 86400, 'days', 'Hohmann half period pi sqrt(a^3/GM), Fact Sheets', 0.5);
  const fast = coastToMoon(M.distance * 1.45);
  add('Trans-lunar coast, fast Apollo-type path (apogee set 45 % beyond the Moon)', fast.hours, APOLLO11.coastHours, 'h', 'Apollo 11: TLI 002:50:13 to lunar orbit insertion 075:49:50', 12);
}

function fmt(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6 || a < 1e-2) return v.toExponential(4);
  return a >= 1000 ? v.toFixed(1) : a >= 10 ? v.toFixed(2) : v.toFixed(4);
}

describe('NASA validation', () => {
  for (const r of rows) {
    it(`${r.quantity}: within ${r.tol} %`, () => {
      expect(Math.abs(r.game / r.ref - 1) * 100).toBeLessThan(r.tol);
    });
  }

  it('circular orbits stay circular (radius wobble under 1 m per lap)', () => {
    expect(flyCircle(200_000).wobble).toBeLessThan(1);
  });

  it('one crew-day of consumables is 5.785 kg (BVAD oxygen + potable water + packaged food)', () => {
    expect(CREW_DAY_KG).toBeCloseTo(5.785, 3);
    // the Supply Ring's 40 crew-days must fit inside its mass
    const ring = getDef('supply-ring');
    expect(ring.utility!.supplyDays! * CREW_DAY_KG).toBeLessThan(ring.dryMass);
  });

  it('prints the table for docs/PHYSICS.md', () => {
    const lines = ['| Quantity | Game value | Reference | Unit | Error % | Reference source |', '|---|---|---|---|---|---|'];
    for (const r of rows) lines.push(`| ${r.quantity} | ${fmt(r.game)} | ${fmt(r.ref)} | ${r.unit} | ${(Math.abs(r.game / r.ref - 1) * 100).toFixed(3)} | ${r.source} |`);
    console.log(`PHYSICS_TABLE_BEGIN\n${lines.join('\n')}\nPHYSICS_TABLE_END`);
  });
});
