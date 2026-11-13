/**
 * Facility layout: four compact rooms around the Vehicle Assembly Building
 * (the hangar), each behind a doorway in a VAB side wall (between the wall
 * columns). Rooms are small and detailed rather than large and empty.
 */

import type { WallOpening } from '../world/slab';

export type RoomId = 'power' | 'lab' | 'warehouse' | 'bunker';

export interface RoomDef {
  id: RoomId;
  name: string;
  /** Interior rectangle (m). */
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Ceiling height. */
  h: number;
  /** Which VAB side wall the door is in: +1 = east (x = +30), -1 = west (x = -30). */
  side: 1 | -1;
  doorZ: number;
  /** Doorway height (cargo doors are tall enough for an 9 m booster on a cart). */
  doorH: number;
  /** Circuit that powers the door motor, the lights and the cart (null = always open). */
  circuit: string | null;
  /** Cart: home inside the room and the bay inside the VAB (x positions on the rail at z = doorZ). */
  cart?: { homeX: number; bayX: number };
}

export const DOOR_W = 4.4;
export const DOOR_H = 4.4;
export const VAB_HALF_W = 30;

export const ROOMS: Record<RoomId, RoomDef> = {
  power: { id: 'power', name: 'POWER ROOM', x0: 30, x1: 42, z0: 16, z1: 32, h: 5, side: 1, doorZ: 24, doorH: 4.4, circuit: null },
  lab: { id: 'lab', name: 'PROPULSION LAB', x0: 30, x1: 48, z0: -11, z1: 11, h: 12, side: 1, doorZ: 0, doorH: 10.5, circuit: 'lab', cart: { homeX: 41, bayX: 24.8 } },
  warehouse: { id: 'warehouse', name: 'WAREHOUSE', x0: -50, x1: -30, z0: -36, z1: -12, h: 12, side: -1, doorZ: -24, doorH: 10.5, circuit: 'warehouse', cart: { homeX: -42, bayX: -24 } },
  bunker: { id: 'bunker', name: 'STORAGE BUNKER', x0: -44, x1: -30, z0: 4, z1: 20, h: 11, side: -1, doorZ: 12, doorH: 10.5, circuit: 'bunker', cart: { homeX: -38.5, bayX: -24 } },
};

export const ROOM_LIST: RoomDef[] = Object.values(ROOMS);

/** Which room (if any) contains the point. */
export function roomAt(x: number, z: number): RoomDef | null {
  for (const r of ROOM_LIST) if (x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) return r;
  return null;
}

/** Repair workbench: against the VAB west wall (pegboard to the wall), with clear floor and the repair pad in front. */
export const WORKBENCH = { x: -29.3, z: 2, yaw: Math.PI / 2, padX: -25.3, padZ: 2, padR: 2.9 };

/** Free-standing power status board in the VAB. */
export const STATUS_BOARD = { x: -14.5, z: 12, yaw: 0.3 };

/** Power room equipment. */
export const POWER_ROOM = {
  generator: { x: 38.6, z: 28.2 },
  battery: { x: 39.6, z: 19.5 },
  panel: { x: 41.86, z: 24.5 },
};

/** Thickness of the wall between the VAB and a side room (hangar half + room half). */
export const SHARED_WALL = 0.3;

/** Extra holes in the VAB side walls (personnel doors, the control room window). Filled by the entry wing. */
export const VAB_EXTRA_OPENINGS: Record<1 | -1, WallOpening[]> = { 1: [], [-1]: [] };

/** Every hole in a VAB side wall: the cargo doorways plus the extras (`a` = z). */
export function vabOpenings(side: 1 | -1): WallOpening[] {
  return [
    ...ROOM_LIST.filter((r) => r.side === side).map((r) => ({ a0: r.doorZ - DOOR_W / 2, a1: r.doorZ + DOOR_W / 2, y0: 0, y1: r.doorH })),
    ...VAB_EXTRA_OPENINGS[side],
  ];
}

/** Side doors of the rooms (personnel doors from the corridors), per room wall. Filled by the entry wing. */
export const ROOM_SIDE_DOORS: Partial<Record<RoomId, Array<{ wall: 'x0' | 'x1' | 'z0' | 'z1'; a0: number; a1: number; y1: number }>>> = {};
