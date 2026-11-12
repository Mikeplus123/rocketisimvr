/**
 * The rocket as the flight simulation sees it: every part with its position
 * along the rocket, its fuel, and whether it is still attached. Built from the
 * same rocket tree, layout and staging analysis the hangar uses, so the flight
 * behaves the way the hangar display promised.
 *
 * Pure TypeScript, no Three.js.
 */
import { CONFIG } from '../../config';
import { computeLayout, type Layout } from '../../building/layout';
import { cloneTree, type RocketTree } from '../../building/rocketTree';
import type { DefLookup, FuelType, PartDef } from '../../parts/types';
import { analyzeStructure, segmentOf, type SeparationEvent, type Structure } from '../staging';
import { blockerOf, centerOfPressure } from '../stats';

export interface VPart {
  uid: string;
  def: PartDef;
  /** Position in the layout frame (root centre = origin, +y up the rocket). */
  x: number;
  y: number;
  z: number;
  /** Fuel left in this tank (kg). */
  fuel: number;
  attached: boolean;
  /** Pool this tank feeds / this engine drinks from ("segment|fuel"). */
  tankPool: string | null;
  enginePool: string | null;
  /** Index of the separation event that drops this part (-1 = never). */
  dropEvent: number;
  // ---- engine runtime
  ignited: boolean;
  /** Shut down for good (non-restartable engine cut, or tank ran dry). */
  dead: boolean;
  hasBurned: boolean;
  /** 0..1 start-up ramp. */
  spool: number;
  /** Thrust this step (N). */
  thrust: number;
}

/** A group of tanks that empties together, in firing order (for the fuel bars). */
export interface StageGroup {
  label: string;
  kind: 'radial' | 'stack' | 'final';
  /** Separation event that drops the group (-1 = the part of the rocket that stays). */
  eventIndex: number;
  tanks: string[];
  engines: string[];
  capacity: number;
}

/** A piece that came off at a separation. */
export interface DroppedPiece {
  uids: string[];
  mass: number;
  /** Centre of mass in the layout frame. */
  comX: number;
  comY: number;
  comZ: number;
  /** Rough size for drag and tumbling. */
  sideArea: number;
  length: number;
  kind: 'radial' | 'stack';
}

export interface BurnResult {
  /** N */
  thrust: number;
  /** kg/s */
  massFlow: number;
  /** Sum of thrust x distance to the centre of mass for steerable engines (N*m). */
  gimbalMoment: number;
  burning: number;
  /** Engines that ran out of fuel during this step. */
  flameouts: string[];
  /** Engines shut down that can never restart. */
  shutdowns: string[];
  /** Thrust-weighted effective exhaust speed (m/s), 0 when not burning. */
  exhaustSpeed: number;
}

const P0 = 101_325;

export class Vehicle {
  readonly tree: RocketTree;
  readonly layout: Layout;
  readonly structure: Structure;
  readonly events: SeparationEvent[];
  readonly parts: Record<string, VPart> = {};
  readonly list: VPart[] = [];
  readonly groups: StageGroup[] = [];
  /** Next separation event to fire. */
  nextEvent = 0;
  brainLevel = 0;

  // ---- mass properties (call massProps() to refresh)
  mass = 0;
  comY = 0;
  inertia = 1;

  // ---- configuration dependent values (refreshed after every separation)
  minY = 0;
  maxY = 0;
  maxR = 0;
  length = 0;
  /** Centre of pressure height and total normal-force slope (per rad, on refArea). */
  copY = 0;
  cnAlpha = 0;
  refArea = 0;
  /** Axial drag area Cd*A at low speed (m^2). */
  cdA = 0;
  sideArea = 0;
  sideY = 0;
  private gimbals: VPart[] = [];
  private fins: VPart[] = [];
  private rcs: VPart[] = [];
  private engines: VPart[] = [];

  constructor(tree: RocketTree, private getDef: DefLookup) {
    this.tree = cloneTree(tree);
    this.layout = computeLayout(this.tree, getDef);
    this.structure = analyzeStructure(this.tree, getDef, this.layout);
    this.events = this.structure.events;
    for (const uid of Object.keys(this.tree.nodes)) {
      const def = getDef(this.tree.nodes[uid].defId);
      const pl = this.layout[uid];
      const seg = segmentOf(this.structure, uid);
      const part: VPart = {
        uid, def, x: pl.x, y: pl.y, z: pl.z,
        fuel: def.tank?.fuelMass ?? 0,
        attached: true,
        tankPool: def.tank ? `${seg}|${def.tank.fuelType}` : null,
        enginePool: def.engine ? `${seg}|${def.engine.fuelType}` : null,
        dropEvent: -1,
        ignited: false, dead: false, hasBurned: false, spool: 0, thrust: 0,
      };
      this.parts[uid] = part;
      this.list.push(part);
      if (def.brain) this.brainLevel = Math.max(this.brainLevel, def.brain.level);
    }
    this.events.forEach((ev, i) => {
      for (const uid of ev.jettison) if (this.parts[uid].dropEvent < 0) this.parts[uid].dropEvent = i;
    });
    this.buildGroups();
    this.refreshConfig();
    this.massProps();
  }

  private buildGroups(): void {
    let stackNo = 0;
    const make = (eventIndex: number, kind: StageGroup['kind']): void => {
      const members = this.list.filter((p) => p.dropEvent === eventIndex);
      const tanks = members.filter((p) => p.def.tank).map((p) => p.uid);
      const engines = members.filter((p) => p.def.engine).map((p) => p.uid);
      const capacity = tanks.reduce((s, u) => s + (this.parts[u].def.tank?.fuelMass ?? 0), 0);
      if (capacity <= 0) return;
      const label = kind === 'radial' ? 'BOOSTERS' : `STAGE ${++stackNo}`;
      this.groups.push({ label, kind, eventIndex, tanks, engines, capacity });
    };
    this.events.forEach((ev, i) => make(i, ev.kind));
    make(-1, 'final');
  }

  get hasNextStage(): boolean {
    return this.nextEvent < this.events.length;
  }

  /** Fuel left in a stage group, 0..1. */
  groupFuel(g: StageGroup): number {
    let f = 0;
    for (const u of g.tanks) f += this.parts[u].fuel;
    return g.capacity > 0 ? f / g.capacity : 0;
  }

  groupActive(g: StageGroup): boolean {
    return g.engines.some((u) => this.parts[u].thrust > 0);
  }

  groupDropped(g: StageGroup): boolean {
    return g.eventIndex >= 0 && g.eventIndex < this.nextEvent;
  }

  /** The part under this engine's nozzle is still attached: it cannot fire. */
  blocked(uid: string): boolean {
    const b = blockerOf(this.tree, this.getDef, uid);
    return b !== null && this.parts[b].attached;
  }

  /** Recomputes mass, centre of mass and pitch inertia from the current fuel. */
  massProps(): void {
    let m = 0;
    let my = 0;
    for (const p of this.list) {
      if (!p.attached) continue;
      const pm = p.def.dryMass + p.fuel;
      m += pm;
      my += pm * p.y;
    }
    const com = m > 0 ? my / m : 0;
    let inertia = 0;
    for (const p of this.list) {
      if (!p.attached) continue;
      const pm = p.def.dryMass + p.fuel;
      const d = p.y - com;
      inertia += pm * (d * d + (p.x * p.x + p.z * p.z) / 2) + (pm * (3 * p.def.radius ** 2 + p.def.height ** 2)) / 12;
    }
    this.mass = m;
    this.comY = com;
    this.inertia = Math.max(1, inertia);
  }

  /** Shape-dependent values; call after parts leave the rocket. */
  refreshConfig(): void {
    const D = CONFIG.flight.drag;
    const nodes: RocketTree['nodes'] = {};
    let minY = Infinity;
    let maxY = -Infinity;
    let maxR = 0;
    let side = 0;
    let sideY = 0;
    const columns = new Map<string, { r: number; top: number; drag: number }>();
    this.gimbals = [];
    this.fins = [];
    this.rcs = [];
    this.engines = [];
    for (const p of this.list) {
      if (!p.attached) continue;
      nodes[p.uid] = this.tree.nodes[p.uid];
      const def = p.def;
      const top = p.y + def.height / 2;
      minY = Math.min(minY, p.y - def.height / 2);
      maxY = Math.max(maxY, top);
      maxR = Math.max(maxR, Math.hypot(p.x, p.z) + def.radius);
      if (def.engine) {
        this.engines.push(p);
        if (def.engine.gimbal) this.gimbals.push(p);
      }
      if (def.control?.finArea) this.fins.push(p);
      else if (def.control?.vacuum) this.rcs.push(p);
      if (def.size === 'radial') {
        const a = def.control?.finArea ?? 0;
        side += a;
        sideY += a * p.y;
        continue;
      }
      if (def.category !== 'payload') {
        const a = 2 * def.radius * def.height;
        side += a;
        sideY += a * p.y;
      }
      // frontal area: one column per stack axis; the front-most part sets the drag
      const key = `${Math.round(p.x * 4)}|${Math.round(p.z * 4)}`;
      const col = columns.get(key);
      if (!col) columns.set(key, { r: def.radius, top, drag: def.drag });
      else {
        col.r = Math.max(col.r, def.radius);
        if (top > col.top) {
          col.top = top;
          col.drag = def.drag;
        }
      }
    }
    if (!isFinite(minY)) {
      minY = 0;
      maxY = 0;
    }
    this.minY = minY;
    this.maxY = maxY;
    this.maxR = maxR;
    this.length = maxY - minY;
    this.sideArea = side;
    this.sideY = side > 0 ? sideY / side : 0;
    let cdA = 0;
    for (const c of columns.values()) cdA += (D.base + D.perDrag * c.drag) * Math.PI * c.r * c.r;
    this.cdA = cdA;
    const cop = centerOfPressure({ rootUid: this.tree.rootUid, nodes }, this.getDef, this.layout);
    this.copY = cop.y;
    this.cnAlpha = cop.total;
    this.refArea = Math.PI * (cop.refDiameter / 2) ** 2;
  }

  /** (CoM - CoP) in body diameters; positive = stable (same definition as the hangar). */
  staticMargin(): number {
    const d = Math.sqrt(this.refArea / Math.PI) * 2;
    return d > 0 && this.cnAlpha > 1e-6 ? (this.comY - this.copY) / d : 0;
  }

  /** Starts every engine that has a clear nozzle. Returns the uids that lit. */
  ignite(kinds: { liquid: boolean; solid: boolean }): string[] {
    const lit: string[] = [];
    for (const p of this.engines) {
      if (p.ignited || p.dead || this.blocked(p.uid)) continue;
      const solid = p.def.engine!.fuelType === 'solid';
      if (solid ? !kinds.solid : !kinds.liquid) continue;
      p.ignited = true;
      lit.push(p.uid);
    }
    return lit;
  }

  private poolFuel(): Record<string, number> {
    const pools: Record<string, number> = {};
    for (const p of this.list) {
      if (p.attached && p.tankPool) pools[p.tankPool] = (pools[p.tankPool] ?? 0) + p.fuel;
    }
    return pools;
  }

  /** True when some attached engine could still produce thrust (now or after staging). */
  canStillThrust(): boolean {
    const pools = this.poolFuel();
    return this.engines.some((p) => !p.dead && (pools[p.enginePool!] ?? 0) > 1e-6 && (p.def.engine!.thrustVac > 0.01));
  }

  /** Engines that are lit and have fuel but are not (yet) dead. */
  burnableNow(): boolean {
    const pools = this.poolFuel();
    return this.engines.some((p) => p.ignited && !p.dead && !this.blocked(p.uid) && (pools[p.enginePool!] ?? 0) > 1e-6);
  }

  /**
   * Runs the engines for one step: thrust and efficiency follow the outside
   * air pressure, fuel drains from the tanks of each engine's own stage.
   * @param throttle 0..1 actual throttle of throttleable engines
   * @param throttleCmd 0..1 commanded throttle (0 shuts liquid engines down)
   * @param pressure ambient pressure (Pa)
   */
  burn(dt: number, throttle: number, throttleCmd: number, pressure: number): BurnResult {
    const F = CONFIG.flight;
    const g0 = CONFIG.physics.g0;
    const k = Math.min(1, Math.max(0, pressure / P0));
    const pools = this.poolFuel();
    const drain: Record<string, number> = {};
    const res: BurnResult = { thrust: 0, massFlow: 0, gimbalMoment: 0, burning: 0, flameouts: [], shutdowns: [], exhaustSpeed: 0 };
    const active: Array<{ p: VPart; thrust: number; mdot: number }> = [];
    for (const p of this.engines) {
      p.thrust = 0;
      if (!p.ignited || p.dead) continue;
      if (this.blocked(p.uid)) continue;
      const e = p.def.engine!;
      const solid = e.fuelType === 'solid';
      p.spool = Math.min(1, p.spool + dt / (solid ? F.spoolSolid : F.spoolLiquid));
      if ((pools[p.enginePool!] ?? 0) <= 1e-9) {
        if (p.hasBurned || solid) {
          p.dead = true;
          res.flameouts.push(p.uid);
        }
        continue;
      }
      const level = e.throttleable ? throttle : 1;
      if (e.throttleable && throttleCmd <= 0 && throttle < 0.02) {
        // commanded shut-down: engines that cannot restart are gone for good
        if (p.hasBurned && !e.restartable) {
          p.dead = true;
          res.shutdowns.push(p.uid);
        }
        continue;
      }
      const thrust = (e.thrustVac + (e.thrustSL - e.thrustVac) * k) * 1000 * level * p.spool;
      const isp = e.ispVac + (e.ispSL - e.ispVac) * k;
      if (thrust <= 0 || isp <= 0) continue;
      const mdot = thrust / (isp * g0);
      drain[p.enginePool!] = (drain[p.enginePool!] ?? 0) + mdot;
      active.push({ p, thrust, mdot });
    }
    // a pool that cannot cover the whole step only burns for part of it
    const frac: Record<string, number> = {};
    for (const key of Object.keys(drain)) frac[key] = Math.min(1, pools[key] / (drain[key] * dt));
    for (const a of active) {
      const f = frac[a.p.enginePool!];
      const thrust = a.thrust * f;
      a.p.thrust = thrust;
      a.p.hasBurned = true;
      res.thrust += thrust;
      res.massFlow += a.mdot * f;
      res.burning++;
      if (a.p.def.engine!.gimbal) res.gimbalMoment += thrust * Math.abs(a.p.y - a.p.def.height / 2 - this.comY);
    }
    for (const p of this.list) {
      if (!p.attached || !p.tankPool || !drain[p.tankPool]) continue;
      const total = pools[p.tankPool];
      if (total <= 0) continue;
      p.fuel -= (p.fuel / total) * drain[p.tankPool] * dt * frac[p.tankPool];
      if (p.fuel < 1e-6) p.fuel = 0;
    }
    if (res.massFlow > 0) res.exhaustSpeed = res.thrust / res.massFlow;
    return res;
  }

  /**
   * Steering torque available besides engine gimbal (N*m): the computer's
   * small attitude thrusters, RCS blocks, and fins while there is air.
   */
  controlTorque(q: number): number {
    const F = CONFIG.flight;
    let t = F.brainTorque[this.brainLevel] ?? 0;
    for (const p of this.rcs) t += F.rcsForce * p.def.control!.authority * Math.abs(p.y - this.comY);
    if (q > 0) {
      for (const p of this.fins) t += 0.5 * F.finControl * p.def.control!.authority * q * p.def.control!.finArea! * Math.abs(p.y - this.comY);
    }
    return t;
  }

  /** Fires the next separation. Returns the pieces that came off (empty if none left). */
  separate(): DroppedPiece[] {
    if (!this.hasNextStage) return [];
    const ev = this.events[this.nextEvent++];
    const dropped = new Set(ev.jettison.filter((u) => this.parts[u].attached));
    // connected pieces inside the dropped set
    const seen = new Set<string>();
    const pieces: DroppedPiece[] = [];
    for (const start of dropped) {
      if (seen.has(start)) continue;
      const uids: string[] = [];
      const queue = [start];
      seen.add(start);
      while (queue.length) {
        const u = queue.shift()!;
        uids.push(u);
        const node = this.tree.nodes[u];
        const near = [...node.children];
        if (node.parent) near.push(node.parent);
        for (const n of near) {
          if (dropped.has(n) && !seen.has(n)) {
            seen.add(n);
            queue.push(n);
          }
        }
      }
      let m = 0;
      let mx = 0;
      let my = 0;
      let mz = 0;
      let side = 0;
      let lo = Infinity;
      let hi = -Infinity;
      for (const u of uids) {
        const p = this.parts[u];
        const pm = p.def.dryMass + p.fuel;
        m += pm;
        mx += pm * p.x;
        my += pm * p.y;
        mz += pm * p.z;
        side += p.def.size === 'radial' ? p.def.control?.finArea ?? 0.1 : 2 * p.def.radius * p.def.height;
        lo = Math.min(lo, p.y - p.def.height / 2);
        hi = Math.max(hi, p.y + p.def.height / 2);
      }
      pieces.push({ uids, mass: m, comX: mx / m, comY: my / m, comZ: mz / m, sideArea: side, length: hi - lo, kind: ev.kind });
    }
    for (const u of dropped) {
      const p = this.parts[u];
      p.attached = false;
      p.thrust = 0;
    }
    this.refreshConfig();
    this.massProps();
    return pieces;
  }

  /** Fuel types of the engines currently producing thrust (for plumes and sound). */
  burningFuels(): Set<FuelType> {
    const s = new Set<FuelType>();
    for (const p of this.engines) if (p.thrust > 0) s.add(p.def.engine!.fuelType);
    return s;
  }

  attachedEngines(): VPart[] {
    return this.engines;
  }
}
