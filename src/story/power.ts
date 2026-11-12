/**
 * Facility power budget (pure logic, unit tested). A diesel generator with a
 * limited output, a battery bank that buffers peaks and stores surplus, and a
 * breaker panel of circuits. More load than generator + battery can deliver
 * trips the main breaker: everything goes dark until it is reset.
 *
 * Teaches the real concept: spacecraft also live on a strict power budget.
 */
import { CONFIG, type StoryDifficulty } from '../config';
import type { PowerSave } from '../core/state';

export type PowerEvent = 'trip' | 'started' | 'dry' | 'batteryEmpty' | 'reset';

export class PowerSystem {
  fuel: number;
  running = false;
  /** Battery charge 0..1. */
  battery: number;
  switches: Record<string, boolean> = {};
  tripped = false;
  /** Transient extra loads by key (crane moving, repairing...), set every frame. */
  extra: Record<string, number> = {};
  /** Cranking in progress (s left). */
  cranking = 0;
  /** Set by surges: the generator output sags for a moment (0..1). */
  sag = 0;
  readonly genKW: number;
  private events: PowerEvent[] = [];
  private everStarted = false;

  constructor(readonly difficulty: StoryDifficulty, save?: PowerSave) {
    const P = CONFIG.power;
    this.genKW = P.generatorKW[difficulty];
    this.fuel = save?.fuel ?? CONFIG.story.generatorFuel[difficulty];
    this.battery = save?.battery ?? P.batteryStart;
    this.running = save?.running ?? false;
    this.tripped = save?.tripped ?? false;
    for (const c of P.circuits) this.switches[c.id] = save?.switches[c.id] ?? false;
    this.everStarted = this.running;
  }

  save(): PowerSave {
    return { fuel: this.fuel, running: this.running, battery: this.battery, switches: { ...this.switches }, tripped: this.tripped };
  }

  get started(): boolean {
    return this.everStarted;
  }

  /** Steady load of the switched-on circuits plus transient loads (kW). */
  loadKW(): number {
    let l = 0;
    for (const c of CONFIG.power.circuits) if (this.switches[c.id]) l += c.kw;
    for (const v of Object.values(this.extra)) l += v;
    return l;
  }

  /** Generator output available right now (kW). */
  genAvailable(): number {
    return this.running ? this.genKW * (1 - this.sag) : 0;
  }

  /** Most the system can deliver right now: generator + battery (kW). */
  capacityKW(): number {
    return this.genAvailable() + (this.battery > 0.001 ? CONFIG.power.batteryMaxKW : 0);
  }

  /** Is there any source at all (generator running or battery charged)? */
  get live(): boolean {
    return !this.tripped && (this.running || this.battery > 0.001);
  }

  /** A circuit has power: switched on, main breaker closed, a source available. */
  powered(id: string): boolean {
    return this.live && !!this.switches[id];
  }

  toggle(id: string): boolean {
    this.switches[id] = !this.switches[id];
    return this.switches[id];
  }

  /** Starts cranking. Returns false without fuel. */
  start(): boolean {
    if (this.running || this.cranking > 0) return true;
    if (this.fuel <= 0) return false;
    this.cranking = CONFIG.power.crankTime;
    return true;
  }

  stop(): void {
    this.running = false;
    this.cranking = 0;
  }

  addFuel(litres: number): void {
    this.fuel += litres;
  }

  /** Main breaker opens (overload or a storm surge). */
  trip(): void {
    if (this.tripped) return;
    this.tripped = true;
    this.events.push('trip');
  }

  /**
   * Closing the main breaker. It trips again at once if the load is still
   * more than the sources can give (returns false then).
   */
  reset(): boolean {
    if (!this.tripped) return true;
    this.tripped = false;
    if (this.loadKW() > this.capacityKW() + 1e-6) {
      this.tripped = true;
      return false;
    }
    this.events.push('reset');
    return true;
  }

  drainEvents(): PowerEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  tick(dt: number): void {
    const P = CONFIG.power;
    if (this.cranking > 0) {
      this.cranking -= dt;
      if (this.cranking <= 0) {
        this.cranking = 0;
        if (this.fuel > 0) {
          this.running = true;
          this.everStarted = true;
          this.events.push('started');
        }
      }
    }
    this.sag = Math.max(0, this.sag - dt * 0.8);
    const load = this.tripped ? 0 : this.loadKW();
    // overload: more than generator + battery can deliver
    if (!this.tripped && load > this.capacityKW() + 1e-6 && (this.running || this.battery > 0.001)) {
      this.trip();
      return;
    }
    const gen = Math.min(load, this.genAvailable());
    const deficit = load - gen;
    // battery covers the rest or charges from the surplus
    const kwMin = P.batteryKWMin;
    if (deficit > 0) {
      const before = this.battery;
      this.battery = Math.max(0, this.battery - (deficit * dt) / 60 / kwMin);
      if (before > 0 && this.battery <= 0) this.events.push('batteryEmpty');
    } else if (this.running) {
      const surplus = Math.min(P.batteryChargeKW, this.genAvailable() - load);
      this.battery = Math.min(1, this.battery + (surplus * dt) / 60 / kwMin);
    }
    // diesel
    if (this.running) {
      this.fuel = Math.max(0, this.fuel - ((P.idleFuelPerMinute + gen * P.fuelPerKWMinute) * dt) / 60);
      if (this.fuel <= 0) {
        this.running = false;
        this.events.push('dry');
      }
    }
  }
}
