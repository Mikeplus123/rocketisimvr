import { describe, expect, it } from 'vitest';
import { CONFIG } from '../config';
import { PowerSystem } from './power';

function run(p: PowerSystem, seconds: number): void {
  for (let t = 0; t < seconds; t += 0.05) p.tick(0.05);
}

describe('PowerSystem', () => {
  it('cranks and starts only with fuel', () => {
    const p = new PowerSystem('normal');
    expect(p.start()).toBe(true);
    run(p, CONFIG.power.crankTime + 0.2);
    expect(p.running).toBe(true);
    expect(p.drainEvents()).toContain('started');
    const dry = new PowerSystem('normal', { fuel: 0, running: false, battery: 0.5, switches: {}, tripped: false });
    expect(dry.start()).toBe(false);
  });

  it('powers switched circuits and burns more fuel under load', () => {
    const p = new PowerSystem('normal', { fuel: 20, running: true, battery: 1, switches: {}, tripped: false });
    p.toggle('vabLights');
    expect(p.powered('vabLights')).toBe(true);
    expect(p.powered('lab')).toBe(false);
    run(p, 60);
    const light = 20 - p.fuel;
    const q = new PowerSystem('normal', { fuel: 20, running: true, battery: 1, switches: { vabLights: true, lab: true, crane: true }, tripped: false });
    run(q, 60);
    expect(20 - q.fuel).toBeGreaterThan(light * 2);
  });

  it('trips the main breaker when the load exceeds generator + battery', () => {
    const switches: Record<string, boolean> = {};
    for (const c of CONFIG.power.circuits) switches[c.id] = true;
    const p = new PowerSystem('normal', { fuel: 20, running: true, battery: 1, switches, tripped: false });
    p.tick(0.05);
    expect(p.tripped).toBe(true);
    expect(p.drainEvents()).toContain('trip');
    expect(p.powered('vabLights')).toBe(false);
    // resetting with the same load trips again; switching things off lets it close
    expect(p.reset()).toBe(false);
    p.switches.launch = false;
    p.switches.lab = false;
    p.switches.crane = false;
    expect(p.reset()).toBe(true);
    expect(p.powered('vabLights')).toBe(true);
  });

  it('the battery covers peaks above the generator and drains', () => {
    const p = new PowerSystem('normal', { fuel: 50, running: true, battery: 1, switches: { lab: true, crane: true, vabLights: true }, tripped: false });
    expect(p.loadKW()).toBeGreaterThan(p.genKW);
    run(p, 30);
    expect(p.tripped).toBe(false);
    expect(p.battery).toBeLessThan(1);
    expect(p.powered('lab')).toBe(true);
  });

  it('the battery charges from surplus and the generator stops when dry', () => {
    const p = new PowerSystem('normal', { fuel: 0.5, running: true, battery: 0.2, switches: { bunker: true }, tripped: false });
    run(p, 20);
    expect(p.battery).toBeGreaterThan(0.2);
    run(p, 120);
    expect(p.running).toBe(false);
    expect(p.drainEvents()).toContain('dry');
    // battery still powers the circuit for a while
    expect(p.powered('bunker')).toBe(true);
  });
});
