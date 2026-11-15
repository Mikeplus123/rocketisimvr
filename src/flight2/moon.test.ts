import { describe, expect, it } from 'vitest';
import { NASA_MOON } from '../sim/nasaData';
import { drain, goodFlyby, lunarState, MOON_SOI, phaseNow, timeFromPerigee, tliPlan, waitForWindow } from './moon';
import { FlightFSM } from './fsm';
import { objectivesFor } from './objectives';

const MU = 3.986004418e14;
const R = 6_371_000;
const r0 = R + 200_000;
const deg = (r: number): number => (r * 180) / Math.PI;

describe('trans-lunar injection', () => {
  it('3-day transfer: time, burn and phase angle', () => {
    const p = tliPlan(r0, NASA_MOON.distance, NASA_MOON.period, MU);
    expect(p.tof / 86400).toBeGreaterThan(2.95);
    expect(p.tof / 86400).toBeLessThan(3.05);
    // Apollo TLI burns were about 3.05 - 3.25 km/s from a ~190 km parking orbit
    expect(p.dv).toBeGreaterThan(3050);
    expect(p.dv).toBeLessThan(3250);
    // the Moon moves 13.2 deg a day: it must lead the burn point by (angle travelled - 3 days of Moon motion)
    expect(deg(p.phase)).toBeCloseTo(deg(p.nu) - (360 / 27.3217) * (p.tof / 86400), 6);
    expect(deg(p.phase)).toBeGreaterThan(105);
    expect(deg(p.phase)).toBeLessThan(140);
    expect(p.ra).toBeGreaterThan(NASA_MOON.distance);
  });
  it('slowest (Hohmann) transfer: about 5 days, phase about 114 deg', () => {
    const h = tliPlan(r0, NASA_MOON.distance, NASA_MOON.period, MU, 30 * 86400);
    expect(h.ra).toBe(NASA_MOON.distance);
    expect(h.tof / 86400).toBeGreaterThan(4.8);
    expect(h.tof / 86400).toBeLessThan(5.1);
    expect(deg(h.nu)).toBeCloseTo(180, 3);
    expect(deg(h.phase)).toBeGreaterThan(112);
    expect(deg(h.phase)).toBeLessThan(117);
    // half the period of the transfer ellipse
    expect(timeFromPerigee(h.a, h.e, h.ra, MU)).toBeCloseTo(Math.PI * Math.sqrt(h.a ** 3 / MU), 0);
  });
  it('window timing: the ship laps the Moon', () => {
    expect(deg(phaseNow(1, 0, 0, 1))).toBeCloseTo(90);
    expect(deg(phaseNow(0, 1, 1, 0))).toBeCloseTo(270);
    const wShip = Math.sqrt(MU / r0 ** 3);
    const wMoon = (2 * Math.PI) / NASA_MOON.period;
    // Moon 10 deg further ahead than wanted: wait until the ship has gained 10 deg
    const t = waitForWindow(2.2, 2.2 - (10 * Math.PI) / 180, wShip, wMoon);
    expect(t).toBeCloseTo(((10 * Math.PI) / 180) / (wShip - wMoon), 6);
    expect(t).toBeLessThan(160);
    expect(waitForWindow(1, 1, wShip, wMoon)).toBe(0);
  });
});

describe('lunar capture', () => {
  const mu = NASA_MOON.mu;
  const Rm = NASA_MOON.radius;
  const r = Rm + 100_000;
  const vc = Math.sqrt(mu / r);
  const moon: [number, number, number, number] = [NASA_MOON.distance, 0, 0, NASA_MOON.orbitalVelocity];
  it('circular 100 km lunar orbit is captured', () => {
    const s = lunarState(moon[0] + r, 0, 0, moon[3] + vc, ...moon, mu, Rm);
    expect(vc).toBeGreaterThan(1600);
    expect(vc).toBeLessThan(1650);
    expect(s.captured).toBe(true);
    expect(s.periAlt).toBeCloseTo(100_000, -2);
    expect(s.apoAlt).toBeCloseTo(100_000, -2);
  });
  it('flyby faster than lunar escape is not', () => {
    const s = lunarState(moon[0] + r, 0, 0, moon[3] + 2500, ...moon, mu, Rm);
    expect(s.energy).toBeGreaterThan(0);
    expect(s.captured).toBe(false);
  });
  it('an orbit that dips into the surface or leaves the sphere of influence is not', () => {
    expect(lunarState(moon[0] + r, 0, 0, moon[3] + vc * 0.6, ...moon, mu, Rm).captured).toBe(false);
    const wide = lunarState(moon[0] + r, 0, 0, moon[3] + vc * 1.405, ...moon, mu, Rm);
    expect(wide.energy).toBeLessThan(0);
    expect(wide.apoAlt + Rm).toBeGreaterThan(MOON_SOI);
    expect(wide.captured).toBe(false);
  });
  it('good flyby band', () => {
    expect(goodFlyby(Rm + 50_000, Rm)).toBe(false);
    expect(goodFlyby(Rm + 2_000_000, Rm)).toBe(true);
    expect(goodFlyby(Rm + 20_000_000, Rm)).toBe(false);
  });
});

describe('coast resources + objectives', () => {
  it('supplies and battery count down', () => {
    const res = { crew: 2, supplyDays: 16, powerW: 900, solarW: 0, batteryWh: 9000 };
    const d = drain(1, 1, 86400, res);
    expect(d.supplies).toBeCloseTo(1 - 2 / 16, 9);
    expect(d.battery).toBe(0); // 900 W for a day needs 21.6 kWh
    expect(drain(1, 0.5, 3600, { ...res, solarW: 1200 }).battery).toBeCloseTo(0.5 + 300 / 9000, 9);
    expect(drain(0.01, 1, 86400 * 3, res).supplies).toBe(0);
  });
  it('objectives tick from the state machine', () => {
    const f = new FlightFSM('moon');
    let o = objectivesFor('moon', f, { switches: false, ignited: false });
    expect(o.filter((x) => x.done).length).toBe(0);
    expect(o[0].active).toBe(true);
    f.start();
    f.history.push('ASCENT', 'COAST', 'ORBIT', 'TLI', 'TRANSFER');
    o = objectivesFor('moon', f, { switches: true, ignited: true, stageDropped: true });
    expect(o.find((x) => x.text.startsWith('TLI'))!.done).toBe(true);
    expect(o.find((x) => x.text.startsWith('Coast: drop'))!.done).toBe(false);
    expect(o.find((x) => x.text.startsWith('Coast: drop'))!.active).toBe(true);
    expect(objectivesFor('orbit', new FlightFSM('orbit'), { switches: true, ignited: true }).some((x) => x.text.includes('spacewalk'))).toBe(true);
  });
});
