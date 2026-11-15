/** Pure data types for rocket parts. No Three.js imports. */

export type SizeClass = 'S' | 'M' | 'L';
export type Category = 'tank' | 'engine' | 'structure' | 'control' | 'top' | 'payload' | 'brain';
export type FuelType = 'kerosene' | 'hydrogen' | 'solid' | 'xenon';
export type NodeSide = 'top' | 'bottom';

/** A stack attachment point on the part's axis. */
export interface NodeDef {
  id: string;
  side: NodeSide;
  size: SizeClass;
  /** Height relative to the part centre (m), before flipping. */
  y: number;
  /** If set, only parts of these categories may attach here. */
  accepts?: Category[];
}

export interface EngineStats {
  /** kN */
  thrustSL: number;
  thrustVac: number;
  /** seconds; shown to the player as "Efficiency" */
  ispSL: number;
  ispVac: number;
  fuelType: FuelType;
  throttleable: boolean;
  gimbal: boolean;
  restartable: boolean;
  /** 0..1, used in Hard mode later */
  reliability: number;
}

export interface TankStats {
  fuelType: FuelType;
  /** kg */
  fuelMass: number;
}

export interface StructureStats {
  /** Max supported load in tonnes. */
  strength: number;
  /** Stack or radial separator (decoupler), if any. */
  separator?: 'stack' | 'radial';
  /** Size adapter: diameters at the bottom and top ends. */
  adapter?: { bottom: SizeClass; top: SizeClass };
}

export interface ControlStats {
  authority: number;
  atmosphere: boolean;
  vacuum: boolean;
  /** m^2 per fin (aerodynamic surfaces only). */
  finArea?: number;
}

export interface PayloadStats {
  missionTag: string;
}

/** Mission equipment: power, communications, science, crew supplies. */
export interface UtilityStats {
  /** Electric power made in sunlight (W). */
  solarW?: number;
  /** Stored energy (Wh). */
  batteryWh?: number;
  /** 'near' = low Earth orbit radio, 'far' = deep-space dish. */
  comms?: 'near' | 'far';
  science?: string;
  /** Food + water + oxygen for this many crew-days. */
  supplyDays?: number;
}

/** Crew module: seats and the interior it adds. */
export interface CrewStats {
  seats: number;
  /** Interior kind used to generate the walkable cabin. */
  interior: 'capsule' | 'deck' | 'habitat' | 'cupola' | 'airlock' | 'lab';
}

export interface BrainStats {
  level: 1 | 2;
  assists: string[];
}

export interface PartDef {
  id: string;
  name: string;
  category: Category;
  tier: 1 | 2 | 3;
  cost: number;
  /** kg, without fuel */
  dryMass: number;
  /** Diameter class; 'radial' for surface-only parts. */
  size: SizeClass | 'radial';
  /** Full vertical extent in metres. Meshes are centred on their origin. */
  height: number;
  /** Largest body radius in metres (for layout, picking and silhouettes). */
  radius: number;
  nodes: NodeDef[];
  /** Can be attached to the side of a host. offset = host surface -> part origin. */
  radialAttach?: { offset: number };
  /** Other parts can be surface-attached to this one. */
  radialHost?: { radius: number; halfHeight: number; single?: boolean };
  /** May be turned upside-down automatically to match a node. */
  flippable?: boolean;
  /** Relative drag coefficient (1 = plain cylinder end-on). */
  drag: number;
  description: string;
  /** Part heritage: one or two true, kid-friendly sentences of NASA history for the label card (sources: docs/NASA_DATA.md). */
  realWorld: string;

  engine?: EngineStats;
  tank?: TankStats;
  structure?: StructureStats;
  control?: ControlStats;
  payload?: PayloadStats;
  brain?: BrainStats;
  utility?: UtilityStats;
  crew?: CrewStats;
}

export type DefLookup = (defId: string) => PartDef;

export const CATEGORY_LABELS: Record<Category, string> = {
  tank: 'Tanks',
  engine: 'Engines',
  structure: 'Structure',
  control: 'Control',
  top: 'Nose',
  payload: 'Payload',
  brain: 'Brain',
};

export const FUEL_LABELS: Record<FuelType, string> = {
  kerosene: 'Kerosene',
  hydrogen: 'Hydrogen',
  solid: 'Solid',
  xenon: 'Xenon',
};
