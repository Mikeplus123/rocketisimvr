/**
 * Rocket statistics: mass, cost, delta-v per stage (Tsiolkovsky), thrust to
 * weight, balance (centre of mass vs centre of pressure) and warnings.
 *
 * Pure functions - no Three.js - so the flight simulation can reuse them.
 */
import { CONFIG } from '../config';
import type { DefLookup, FuelType, PartDef } from '../parts/types';
import { FUEL_LABELS } from '../parts/types';
import { partAtNode, type RocketTree } from '../building/rocketTree';
import { computeLayout, layoutBounds, type Bounds, type Layout } from '../building/layout';
import { analyzeStructure, segmentOf, type Structure } from './staging';

export interface StageStats {
  /** 1 = fires first (lift-off). */
  index: number;
  engineUids: string[];
  /** Human readable, e.g. '2x "Thumper" + "Hammer"'. */
  engineLabel: string;
  /** Whole-rocket mass when this stage ignites / burns out (kg). */
  wetMass: number;
  dryMass: number;
  /** m/s */
  deltaV: number;
  /** s */
  burnTime: number;
  /** N at ignition */
  thrust: number;
  /** Thrust-to-weight at ignition (Earth gravity). */
  twr: number;
  seaLevel: boolean;
  /** Parts jettisoned when this stage is finished. */
  droppedUids: string[];
}

export type Severity = 'error' | 'caution';
export interface Warning {
  id: string;
  severity: Severity;
  text: string;
}

export interface RocketStats {
  partCount: number;
  /** kg */
  totalMass: number;
  dryMass: number;
  fuelMass: number;
  cost: number;
  stages: StageStats[];
  /** m/s */
  totalDeltaV: number;
  /** Lift-off thrust-to-weight ratio. */
  twr: number;
  /** N */
  liftoffThrust: number;
  height: number;
  maxDiameter: number;
  /** Heights in the layout frame (root centre = 0); see `bounds`. */
  comY: number;
  copY: number;
  bounds: Bounds;
  /** (CoM - CoP) in body diameters. Positive = stable. */
  stabilityMargin: number;
  stable: boolean;
  /** Unstable, but a gimballed engine + computer could hold it. */
  gimbalAssist: boolean;
  hasEngine: boolean;
  hasComputer: boolean;
  warnings: Warning[];
  /** Id of the furthest delta-v target reached, or null. */
  reach: string | null;
  layout: Layout;
  structure: Structure;
}

const G0 = CONFIG.physics.g0;

/** Tsiolkovsky rocket equation. */
export function tsiolkovsky(isp: number, m0: number, m1: number, g0 = G0): number {
  if (m0 <= 0 || m1 <= 0 || m1 >= m0) return 0;
  return isp * g0 * Math.log(m0 / m1);
}

function fuelOf(def: PartDef): number {
  return def.tank?.fuelMass ?? 0;
}

/** The part hanging under an engine's nozzle blocks it until it is dropped. */
export function blockerOf(tree: RocketTree, getDef: DefLookup, uid: string): string | null {
  const def = getDef(tree.nodes[uid].defId);
  if (!def.nodes.some((n) => n.id === 'bottom')) return null;
  return partAtNode(tree, uid, 'bottom');
}

function describeEngines(tree: RocketTree, getDef: DefLookup, uids: string[]): string {
  const counts = new Map<string, number>();
  for (const u of uids) {
    const name = getDef(tree.nodes[u].defId).name.match(/"[^"]+"/)?.[0] ?? getDef(tree.nodes[u].defId).name;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].map(([n, c]) => (c > 1 ? `${c}x ${n}` : n)).join(' + ');
}

/**
 * Burns the rocket stage by stage and returns the delta-v budget.
 * Handles serial staging and parallel boosters (boosters and core burning
 * together, boosters dropped when empty).
 */
export function simulateStages(tree: RocketTree, getDef: DefLookup, structure: Structure): StageStats[] {
  const remaining = new Set(Object.keys(tree.nodes));
  const fuel: Record<string, number> = {};
  for (const uid of remaining) fuel[uid] = fuelOf(getDef(tree.nodes[uid].defId));
  let pending = [...structure.events];
  const stages: StageStats[] = [];
  let cur: StageStats | null = null;

  const mass = () => {
    let m = 0;
    for (const uid of remaining) m += getDef(tree.nodes[uid].defId).dryMass + fuel[uid];
    return m;
  };
  const poolKey = (uid: string, type: FuelType) => `${segmentOf(structure, uid)}|${type}`;
  const poolFuel = () => {
    const pools: Record<string, number> = {};
    for (const uid of remaining) {
      const t = getDef(tree.nodes[uid].defId).tank;
      if (t) pools[poolKey(uid, t.fuelType)] = (pools[poolKey(uid, t.fuelType)] ?? 0) + fuel[uid];
    }
    return pools;
  };

  interface Active { uid: string; thrust: number; mdot: number; pool: string }
  const activeEngines = (seaLevel: boolean): Active[] => {
    const pools = poolFuel();
    const out: Active[] = [];
    for (const uid of remaining) {
      const e = getDef(tree.nodes[uid].defId).engine;
      if (!e) continue;
      const blocker = blockerOf(tree, getDef, uid);
      if (blocker && remaining.has(blocker)) continue;
      const thrust = (seaLevel ? e.thrustSL : e.thrustVac) * 1000;
      const isp = seaLevel ? e.ispSL : e.ispVac;
      if (thrust <= 0 || isp <= 0) continue;
      const pool = poolKey(uid, e.fuelType);
      if ((pools[pool] ?? 0) <= 1e-6) continue;
      out.push({ uid, thrust, mdot: thrust / (isp * G0), pool });
    }
    return out;
  };

  const closeStage = (dropped: string[]) => {
    if (cur) {
      cur.droppedUids = dropped;
      stages.push(cur);
      cur = null;
    }
  };

  for (let guard = 0; guard < 400; guard++) {
    const seaLevel = stages.length === 0;
    const active = activeEngines(seaLevel);
    const activeSet = new Set(active.map((a) => a.uid));

    // Fire the next separator whose engines are all spent.
    const idx = pending.findIndex((ev) => {
      const engines = ev.jettison.filter((u) => remaining.has(u) && getDef(tree.nodes[u].defId).engine);
      return engines.length > 0 && engines.every((u) => !activeSet.has(u));
    });
    if (idx >= 0) {
      const ev = pending[idx];
      const dropped = ev.jettison.filter((u) => remaining.has(u));
      closeStage(dropped);
      dropped.forEach((u) => remaining.delete(u));
      pending = pending.filter((p) => p !== ev && p.separators.some((s) => remaining.has(s)));
      continue;
    }
    if (!active.length) break;

    // Burn until the first fuel pool runs dry.
    const pools = poolFuel();
    const drain: Record<string, number> = {};
    let thrust = 0;
    let mdot = 0;
    for (const a of active) {
      drain[a.pool] = (drain[a.pool] ?? 0) + a.mdot;
      thrust += a.thrust;
      mdot += a.mdot;
    }
    let dt = Infinity;
    for (const k of Object.keys(drain)) dt = Math.min(dt, pools[k] / drain[k]);
    const m0 = mass();
    const m1 = m0 - mdot * dt;
    const dv = (thrust / mdot) * Math.log(m0 / m1);

    if (!cur) {
      cur = {
        index: stages.length + 1,
        engineUids: active.map((a) => a.uid),
        engineLabel: describeEngines(tree, getDef, active.map((a) => a.uid)),
        wetMass: m0, dryMass: m1, deltaV: 0, burnTime: 0,
        thrust, twr: thrust / (m0 * G0), seaLevel, droppedUids: [],
      };
    }
    cur.deltaV += dv;
    cur.burnTime += dt;
    cur.dryMass = m1;

    for (const uid of remaining) {
      const t = getDef(tree.nodes[uid].defId).tank;
      if (!t) continue;
      const k = poolKey(uid, t.fuelType);
      if (!drain[k] || pools[k] <= 0) continue;
      fuel[uid] -= (fuel[uid] / pools[k]) * drain[k] * dt;
      if (fuel[uid] < 1e-6) fuel[uid] = 0;
    }
  }
  closeStage([]);
  return stages;
}

/** Centre of mass height (layout frame), fully fuelled. */
export function centerOfMass(tree: RocketTree, getDef: DefLookup, layout: Layout): { y: number; mass: number } {
  let m = 0;
  let my = 0;
  for (const uid of Object.keys(tree.nodes)) {
    const def = getDef(tree.nodes[uid].defId);
    const pm = def.dryMass + fuelOf(def);
    m += pm;
    my += pm * (layout[uid]?.y ?? 0);
  }
  return { y: m > 0 ? my / m : 0, mass: m };
}

/**
 * Approximate centre of pressure (simplified Barrowman): nose cones, widening
 * adapters and fins create side force; cylinders add a little.
 */
export function centerOfPressure(
  tree: RocketTree,
  getDef: DefLookup,
  layout: Layout,
): { y: number; refDiameter: number; total: number } {
  const A = CONFIG.physics.aero;
  let rRef = 0;
  for (const uid of Object.keys(tree.nodes)) {
    const def = getDef(tree.nodes[uid].defId);
    if (def.size !== 'radial') rRef = Math.max(rRef, def.radius);
  }
  if (rRef === 0) return { y: 0, refDiameter: 0, total: 0 };
  const aRef = Math.PI * rRef * rRef;
  let sum = 0;
  let sumY = 0;
  for (const uid of Object.keys(tree.nodes)) {
    const node = tree.nodes[uid];
    const def = getDef(node.defId);
    const pl = layout[uid];
    if (!pl) continue;
    let cn = 0;
    if (def.category === 'payload') {
      cn = 0; // rides inside a fairing or is too small to matter
    } else if (def.category === 'top') {
      cn = A.noseCn * (def.radius / rRef) ** 2;
    } else if (def.structure?.adapter) {
      const rb = CONFIG.sizes[def.structure.adapter.bottom] / 2;
      const rt = CONFIG.sizes[def.structure.adapter.top] / 2;
      cn = (2 * (rb * rb - rt * rt)) / (rRef * rRef) * (pl.flipped ? -1 : 1);
    } else if (def.control?.finArea) {
      cn = (A.finCnPerArea * def.control.finArea) / aRef;
    } else if (def.size !== 'radial') {
      cn = (A.bodyCnPerPlanform * (2 * def.radius * def.height)) / aRef;
    }
    sum += cn;
    sumY += cn * pl.y;
  }
  return { y: sum > 1e-6 ? sumY / sum : 0, refDiameter: rRef * 2, total: sum };
}

export function emptyStats(): RocketStats {
  return {
    partCount: 0, totalMass: 0, dryMass: 0, fuelMass: 0, cost: 0, stages: [], totalDeltaV: 0,
    twr: 0, liftoffThrust: 0, height: 0, maxDiameter: 0, comY: 0, copY: 0,
    bounds: { minY: 0, maxY: 0, maxR: 0 }, stabilityMargin: 0, stable: true, gimbalAssist: false,
    hasEngine: false, hasComputer: false, warnings: [], reach: null, layout: {},
    structure: { control: null, chain: {}, events: [] },
  };
}

/** Everything the wall display and HUD need, from the rocket tree alone. */
export function computeStats(tree: RocketTree, getDef: DefLookup): RocketStats {
  const uids = Object.keys(tree.nodes);
  if (!uids.length) return emptyStats();

  const layout = computeLayout(tree, getDef);
  const bounds = layoutBounds(tree, layout, getDef);
  const structure = analyzeStructure(tree, getDef, layout);
  const stages = simulateStages(tree, getDef, structure);

  let dryMass = 0;
  let fuelMass = 0;
  let cost = 0;
  for (const uid of uids) {
    const def = getDef(tree.nodes[uid].defId);
    dryMass += def.dryMass;
    fuelMass += fuelOf(def);
    cost += def.cost;
  }
  const totalMass = dryMass + fuelMass;
  const totalDeltaV = stages.reduce((s, st) => s + st.deltaV, 0);
  const first = stages[0];
  const liftoffThrust = first && first.seaLevel ? first.thrust : 0;
  const twr = totalMass > 0 ? liftoffThrust / (totalMass * G0) : 0;

  const com = centerOfMass(tree, getDef, layout);
  const cop = centerOfPressure(tree, getDef, layout);
  const margin = cop.refDiameter > 0 && cop.total > 1e-6 ? (com.y - cop.y) / cop.refDiameter : 0;
  const stable = margin >= 0;

  const defs = uids.map((u) => getDef(tree.nodes[u].defId));
  const hasEngine = defs.some((d) => d.engine);
  const hasComputer = defs.some((d) => d.brain);
  const firstStageGimbal = !!first && first.engineUids.some((u) => getDef(tree.nodes[u].defId).engine?.gimbal);
  const gimbalAssist = !stable && firstStageGimbal && hasComputer;

  // ---- warnings
  const warnings: Warning[] = [];
  if (!hasEngine) warnings.push({ id: 'no-engine', severity: 'error', text: 'No engine - the rocket cannot lift off' });
  if (!hasComputer) warnings.push({ id: 'no-computer', severity: 'error', text: 'No flight computer - required for launch' });

  // Fuel plumbing: engines draw from tanks of their own stage segment.
  const tanksBy: Record<string, number> = {};
  const enginesBy: Record<string, number> = {};
  for (const uid of uids) {
    const def = getDef(tree.nodes[uid].defId);
    const seg = segmentOf(structure, uid);
    if (def.tank) tanksBy[`${seg}|${def.tank.fuelType}`] = (tanksBy[`${seg}|${def.tank.fuelType}`] ?? 0) + 1;
    if (def.engine) enginesBy[`${seg}|${def.engine.fuelType}`] = (enginesBy[`${seg}|${def.engine.fuelType}`] ?? 0) + 1;
  }
  const seen = new Set<string>();
  for (const uid of uids) {
    const def = getDef(tree.nodes[uid].defId);
    const seg = segmentOf(structure, uid);
    if (def.engine && !tanksBy[`${seg}|${def.engine.fuelType}`]) {
      const key = `nofuel|${def.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        warnings.push({
          id: 'engine-no-fuel', severity: 'error',
          text: `${def.name}: no ${FUEL_LABELS[def.engine.fuelType].toLowerCase()} tank in its stage`,
        });
      }
    }
    if (def.tank && !def.engine && !enginesBy[`${seg}|${def.tank.fuelType}`]) {
      const key = `noengine|${def.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        warnings.push({
          id: 'tank-no-engine', severity: 'error',
          text: `${def.name}: no ${FUEL_LABELS[def.tank.fuelType].toLowerCase()} engine in its stage`,
        });
      }
    }
  }
  if (hasEngine && twr < CONFIG.physics.twrRed) {
    warnings.push({
      id: 'low-twr', severity: 'error',
      text: twr <= 0 ? 'No thrust at lift-off' : 'Too heavy to lift off - add thrust or remove mass',
    });
  }
  if (!stable) {
    warnings.push(
      gimbalAssist
        ? { id: 'unstable', severity: 'caution', text: 'Nose-heavy drag: engine gimbal must hold it straight - fins near the bottom help' }
        : { id: 'unstable', severity: 'error', text: 'Unstable: drag centre is ahead of mass centre - add fins near the bottom' },
    );
  }

  let reach: string | null = null;
  for (const t of CONFIG.physics.targets) if (totalDeltaV >= t.dv) reach = t.id;

  return {
    partCount: uids.length, totalMass, dryMass, fuelMass, cost, stages, totalDeltaV, twr, liftoffThrust,
    height: bounds.maxY - bounds.minY, maxDiameter: cop.refDiameter, comY: com.y, copY: cop.y, bounds,
    stabilityMargin: margin, stable, gimbalAssist, hasEngine, hasComputer, warnings, reach, layout, structure,
  };
}
