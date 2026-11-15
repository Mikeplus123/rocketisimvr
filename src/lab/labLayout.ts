/**
 * Lab build station layout: ONE table, metres, relative to the player spot
 * (shoulder point of someone standing at the table edge nearest the lab entrance).
 */
import type { LayoutItem } from '../core/layoutTable';

/** The (final) hologram table model: centre, radius, top height. Same numbers as room.ts TABLE. */
const T = { x: 0, z: 0.4, r: 0.6, top: 0.9 };

/** World position of the reference point (standing 0.3 m outside the table edge, shoulder height). */
export const LAB_SPOT = { x: T.x, y: 1.35, z: T.z + T.r + 0.3 };

export const LAB_LAYOUT: LayoutItem[] = [
  // build stand (turntable top) at the near table edge
  { id: 'stand', kind: 'prop', pos: [0, T.top - LAB_SPOT.y, -0.6], rot: [0, 0, 0], size: [0.56, 0.02, 0.56] },
  // nearest point of the turntable rim (grab and move round)
  { id: 'rim', kind: 'handle', interact: true, pos: [0, T.top + 0.012 - LAB_SPOT.y, -0.32], rot: [0, 0, 0], size: [0.05, 0.05, 0.05], over: ['stand'] },
  // lift lever: vertical slot beside the stand
  { id: 'lift', kind: 'lever', interact: true, pos: [0.3, -0.3, -0.15], rot: [0, 0, 0], size: [0.05, 0.45, 0.05] },
];

const item = (id: string): LayoutItem => LAB_LAYOUT.find((i) => i.id === id)!;

/** World-space build stand (centre, radius, top) and lift lever, derived from the table above. */
export const STAND = { x: LAB_SPOT.x + item('stand').pos[0], z: LAB_SPOT.z + item('stand').pos[2], r: item('stand').size[0] / 2, top: T.top };
export const LIFT_LEVER = {
  x: LAB_SPOT.x + item('lift').pos[0] + 0.1,
  z: LAB_SPOT.z + item('lift').pos[2],
  y0: LAB_SPOT.y + item('lift').pos[1] - 0.2,
  y1: LAB_SPOT.y + item('lift').pos[1] + 0.2,
};
