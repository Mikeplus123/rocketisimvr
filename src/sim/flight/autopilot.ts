/**
 * Debug autopilot (development only): flies a simple gravity turn to orbit.
 * Used by the tests and the debug API to check that the physics and the
 * part balance let a well-built rocket reach orbit. Pure TypeScript.
 */
import { CONFIG } from '../../config';
import { FlightSim } from './flightSim';

export type AutopilotPhase = 'ascent' | 'coast' | 'insert' | 'done';

export interface AutopilotOptions {
  /** Height to raise the highest point of the path to before coasting (m). */
  targetApo: number;
  /** The burn at the top ends once the lowest point is above this (m). */
  targetPeri: number;
  /** Keep the stress meter below this by throttling down. */
  maxStress: number;
}

const DEG = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export class Autopilot {
  phase: AutopilotPhase = 'ascent';
  readonly opts: AutopilotOptions;
  private stageTimer = 0;

  constructor(private sim: FlightSim, opts: Partial<AutopilotOptions> = {}) {
    this.opts = { targetApo: 185_000, targetPeri: 150_000, maxStress: 0.7, ...opts };
  }

  /** Call once per physics step (or frame) before advancing the simulation. */
  update(dt: number): void {
    const sim = this.sim;
    if (sim.phase !== 'flight') return;
    const v = sim.vehicle;
    const E = CONFIG.flight.earth;
    const input = sim.input;

    // ---- staging: drop a stage when all of its engines have stopped for good
    if (v.hasNextStage) {
      const ev = v.events[v.nextEvent];
      const engines = ev.jettison.filter((u) => v.parts[u].attached && v.parts[u].def.engine);
      const spent = engines.length === 0
        ? sim.burning === 0 && !v.burnableNow()
        : engines.every((u) => v.parts[u].dead || (v.parts[u].ignited && !v.burnableNow() && sim.burning === 0));
      if (spent && sim.liftedOff) {
        this.stageTimer += dt;
        if (this.stageTimer > 0.6) {
          sim.stage();
          this.stageTimer = 0;
        }
      } else this.stageTimer = 0;
    }

    const up = sim.theta;
    const horizon = up + Math.PI / 2; // east
    const orbit = sim.orbit;

    if (this.phase === 'ascent') {
      // pitch program, kept close to the airflow while the air is thick
      const want = horizon - sim.guidance() * DEG;
      let target = want;
      if (sim.q > 2500 && sim.surfaceSpeed > 60) {
        const pro = sim.progradeAng;
        const off = Math.atan2(Math.sin(want - pro), Math.cos(want - pro));
        target = pro + clamp(off, -3.5 * DEG, 3.5 * DEG);
      }
      input.targetAng = sim.alt < 120 ? up : target;
      // protect the airframe around Max-Q
      const over = sim.stress - this.opts.maxStress;
      input.throttle = clamp(input.throttle - over * dt * 3 + (over < -0.08 ? dt * 0.6 : 0), 0.35, 1);
      if (orbit.apoAlt >= this.opts.targetApo) {
        input.throttle = 0;
        this.phase = 'coast';
      }
    } else if (this.phase === 'coast') {
      input.targetAng = Math.atan2(sim.vy, sim.vx);
      input.throttle = 0;
      // drag ate some of the height: top it up while still climbing in thin air
      if (orbit.apoAlt < this.opts.targetApo - 6000 && sim.vVert > 0 && sim.q < 1500) input.throttle = 1;
      const need = Math.max(0, Math.sqrt(E.mu / orbit.ra) - this.speedAtApo());
      const acc = this.fullThrustAccel();
      const burnTime = acc > 0 ? need / acc : 0;
      if (sim.altCom > E.spaceAlt && (orbit.timeToApo < burnTime * 0.5 + 2 || sim.vVert < 0)) this.phase = 'insert';
    } else if (this.phase === 'insert') {
      // burn along the horizon, tilting a little to stay level
      const gamma = clamp(-sim.vVert / 120, -0.2, 0.5);
      input.targetAng = horizon - gamma;
      input.throttle = 1;
      if (orbit.bound && orbit.periAlt >= this.opts.targetPeri) {
        input.throttle = 0;
        this.phase = 'done';
      }
    } else {
      input.throttle = 0;
      input.targetAng = Math.atan2(sim.vy, sim.vx);
    }
  }

  /** Seconds before the top of the arc at which the orbit burn has to start: half the burn, so it is centred on the top. */
  insertLead(): number {
    const need = Math.max(0, Math.sqrt(CONFIG.flight.earth.mu / this.sim.orbit.ra) - this.speedAtApo());
    const acc = this.fullThrustAccel();
    return (acc > 0 ? need / acc : 0) * 0.5 + 2;
  }

  /** Attitude for the orbit burn: along the horizon, nose a little up while the rocket is falling. */
  insertAngle(): number {
    return this.sim.theta + Math.PI / 2 - clamp(-this.sim.vVert / 120, -0.2, 0.5);
  }

  private speedAtApo(): number {
    const o = this.sim.orbit;
    return o.bound ? Math.abs(o.h) / o.ra : this.sim.orbitalSpeed;
  }

  /** Acceleration the engines that can fire next would give (m/s^2). */
  private fullThrustAccel(): number {
    const v = this.sim.vehicle;
    let thrust = 0;
    for (const p of v.attachedEngines()) {
      if (p.dead || v.blocked(p.uid)) continue;
      thrust += p.def.engine!.thrustVac * 1000;
    }
    if (thrust === 0 && v.hasNextStage) {
      // engines of the next stage are still covered
      const ev = v.events[v.nextEvent];
      const gone = new Set(ev.jettison);
      for (const p of v.attachedEngines()) if (!gone.has(p.uid) && !p.dead) thrust += p.def.engine!.thrustVac * 1000;
    }
    return thrust / Math.max(1, v.mass);
  }
}

/** Convenience for tests / balance checks: fly a rocket on autopilot until it is done. */
export function flyToOrbit(sim: FlightSim, maxTime = 3000, opts: Partial<AutopilotOptions> = {}): Autopilot {
  const ap = new Autopilot(sim, opts);
  const dt = CONFIG.flight.dt;
  sim.launch();
  while (sim.phase === 'flight' && sim.met < maxTime && ap.phase !== 'done') {
    ap.update(dt);
    sim.step(dt);
  }
  return ap;
}
