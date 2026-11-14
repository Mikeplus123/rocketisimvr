/**
 * Where the parts are. Each area holds a different family, so choosing where
 * to send power is a design choice:
 *   Warehouse      - kerosene tanks and heavy kerosene engines (strong, heavy)
 *   Propulsion Lab - hydrogen tanks + the efficient hydrogen engine (light, weak thrust)
 *   Storage Bunker - solid boosters, separators, fins, nose cones
 *   Scattered      - flight computers, a few small parts
 * There are more parts than any one rocket needs.
 */
import { CONFIG, type StoryDifficulty } from '../config';
import { rng } from '../parts/textures';
import type { PartDef } from '../parts/types';

export interface Spawn {
  defId: string;
  x: number;
  z: number;
  /** Base height (tables, shelves). */
  y?: number;
  rotY?: number;
  /** Never damaged (key parts placed for the story). */
  pristine?: boolean;
}

export const PART_SPAWNS: Spawn[] = [
  // ---------------------------------------------------------- Warehouse
  { defId: 'tank-kero-l', x: -37, z: -17.6 },
  { defId: 'tank-kero-m', x: -44, z: -30.2 },
  { defId: 'tank-kero-m', x: -36.6, z: -30.6 },
  { defId: 'tank-kero-s', x: -44.6, z: -17.4 },
  { defId: 'tank-kero-s', x: -41.4, z: -17.3 },
  { defId: 'engine-hammer', x: -33.8, z: -28.6 },
  { defId: 'engine-spark', x: -46.2, z: -27.8 },
  { defId: 'engine-spark', x: -33.2, z: -19.6 },
  { defId: 'adapter-s-m', x: -31.6, z: -31.4 },
  // ------------------------------------------------------ Propulsion Lab
  { defId: 'tank-hydro-m', x: 35.8, z: -5.6 },
  { defId: 'tank-hydro-m', x: 38.6, z: -5.2 },
  { defId: 'tank-hydro-l', x: 41.5, z: 6.4 },
  { defId: 'engine-frost', x: 35.4, z: 6.2 },
  { defId: 'interstage-m', x: 42.2, z: -6.4 },
  { defId: 'computer-advanced', x: 38.2, z: -10.2, y: 0.95, pristine: true },
  { defId: 'adapter-m-l', x: 32.6, z: 7.5 },
  { defId: 'adapter-m-l', x: 44.6, z: -2.6 },
  // ------------------------------------------------------ Storage Bunker
  { defId: 'engine-thumper', x: -37.6, z: 15.6 },
  { defId: 'engine-thumper', x: -34.6, z: 15.2 },
  { defId: 'engine-thumper', x: -31.6, z: 15.8 },
  { defId: 'sep-stack-s', x: -34.0, z: 9.0, y: 0.95 },
  { defId: 'sep-stack-m', x: -36.8, z: 8.9 },
  { defId: 'sep-radial', x: -32.6, z: 9.2, y: 0.95 },
  { defId: 'sep-radial', x: -32.3, z: 8.6, y: 0.95 },
  { defId: 'sep-radial', x: -33.6, z: 9.4, y: 0.95 },
  { defId: 'fin', x: -41.4, z: 9.4 },
  { defId: 'fin', x: -41.4, z: 10.6 },
  { defId: 'fin', x: -41.4, z: 13.4 },
  { defId: 'fin', x: -41.4, z: 14.6 },
  { defId: 'nose-s', x: -31.4, z: 6.6 },
  { defId: 'nose-s', x: -31.4, z: 11.2 },
  { defId: 'nose-s', x: -31.6, z: 13.2 },
  { defId: 'nose-m', x: -35.6, z: 5.6 },
  { defId: 'rcs', x: -40.2, z: 9.6 },
  { defId: 'rcs', x: -40.2, z: 14.4 },
  // ------------------------------------------------------------- VAB
  { defId: 'capsule', x: -16, z: 24, pristine: true },
  { defId: 'computer-basic', x: 4.6, z: 18.4, pristine: true },
  { defId: 'sep-stack-s', x: 16, z: 26 },
  { defId: 'fin', x: -18.6, z: 30.4 },
  { defId: 'fin', x: -18.0, z: 31.6 },
];

/** Story rule: tanks, engines and boosters are too heavy to carry. */
export function isHeavy(def: PartDef): boolean {
  return def.category === 'tank' || def.category === 'engine' || def.dryMass >= 1000;
}

/** Damage for every spawn (deterministic per run seed). */
export function rollDamage(d: StoryDifficulty, seed: number): number[] {
  const r = rng(seed);
  const p = CONFIG.story.damageChance[d];
  return PART_SPAWNS.map((s) => (!s.pristine && r() < p ? 0.3 + r() * 0.5 : 0));
}

export interface ItemSpot {
  id: string;
  x: number;
  y: number;
  z: number;
}

/** Fuel cans (the first `CONFIG.story.fuelCans[d]` are used). */
export const FUEL_CANS: ItemSpot[] = [
  { id: 'can:vab1', x: 44.6, y: 0, z: 47.2 },
  { id: 'can:power', x: 31.4, y: 0, z: 17.4 },
  { id: 'can:warehouse', x: -47.2, y: 0, z: -14.2 },
  { id: 'can:bunker', x: -31.4, y: 0, z: 19 },
  { id: 'can:lab', x: 46.6, y: 0, z: 9.4 },
  { id: 'can:vab2', x: -20.4, y: 0, z: 40.2 },
];

/** Flashlight batteries inside the facility. */
export const BATTERIES: ItemSpot[] = [
  { id: 'bat:bench', x: -29.15, y: 0.96, z: 3.05 },
  { id: 'bat:locker', x: 43.5, y: 0.49, z: 48.9 },
  { id: 'bat:bunker', x: -41.2, y: 0, z: 18.6 },
  { id: 'bat:lab', x: 44.2, y: 0.95, z: 10.2 },
];

/** Cockpit modules (installed at the cockpit workstation). */
export const MODULE_SPOTS: Array<ItemSpot & { module: string }> = [
  { id: 'mod:seat', module: 'seat', x: -22.4, y: 0, z: 36.4 },
  { id: 'mod:wheel', module: 'wheel', x: 36.2, y: 0.95, z: 10.2 },
  { id: 'mod:throttle', module: 'throttle', x: -42.2, y: 0, z: 6.4 },
  { id: 'mod:switches', module: 'switches', x: 31.8, y: 0.83, z: 30.7 },
  { id: 'mod:camera', module: 'camera', x: -48.6, y: 0, z: -13.2 },
  { id: 'mod:fuel', module: 'fuel', x: 31.2, y: 0, z: -9.6 },
  { id: 'mod:nav', module: 'nav', x: 39.3, y: 4.17, z: -23.2 },
  { id: 'mod:guidance', module: 'guidance', x: 45.2, y: 0.02, z: 35.9 },
];

/** Cockpit workstation: capsule mock-up against the VAB east wall, open side facing the hall. */
export const WORKSTATION = { x: 27.6, z: 12.4, yaw: -Math.PI / 2 };

/** Notes in the facility. */
export const FACILITY_NOTES: Array<ItemSpot & { note: string }> = [
  { id: 'note:window', note: 'window', x: 45.9, y: 0.76, z: 40.4 },
  { id: 'note:powerBudget', note: 'powerBudget', x: 41.3, y: 0.95, z: 21.2 },
  { id: 'note:generator', note: 'generator', x: 36.2, y: 0.32, z: 26.9 },
  { id: 'note:lastShift', note: 'lastShift', x: 43.9, y: 0.49, z: 48.95 },
  { id: 'note:tli', note: 'tli', x: 39.0, y: 4.17, z: -24.6 },
  { id: 'note:vanAllen', note: 'vanAllen', x: 33.6, y: 0.95, z: -10.2 },
  { id: 'note:hydrogen', note: 'hydrogen', x: 43.2, y: 0.95, z: 10.2 },
  { id: 'note:solid', note: 'solid', x: -34.3, y: 0.96, z: 9.5 },
  { id: 'note:southPole', note: 'southPole', x: 9.4, y: 0.02, z: 11.6 },
  { id: 'note:artemis', note: 'artemis', x: 41.8, y: 1.1, z: 56.5 },
  { id: 'note:workbench', note: 'workbench', x: -29.2, y: 0.955, z: 1.45 },
  { id: 'note:partsMap', note: 'partsMap', x: -13.6, y: 0.02, z: 12.9 },
  { id: 'note:cockpitKit', note: 'cockpitKit', x: 26.3, y: 0.31, z: 12.4 },
  { id: 'note:gravityTurn', note: 'gravityTurn', x: 26.3, y: 0.31, z: 11.0 },
  { id: 'note:maxQ', note: 'maxQ', x: 26.3, y: 0.31, z: 13.8 },
];
