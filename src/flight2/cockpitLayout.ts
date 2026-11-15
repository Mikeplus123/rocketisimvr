/**
 * Cockpit layout: ONE data table. Metres, relative to the seated eye point (origin),
 * looking down -Z, +Y up. Each item's face / label normal is its local +Z.
 * `cockpit.ts` builds everything from this table; `flight2.test.ts` checks it
 * (no overlaps, reach 0.30-0.75 m, labels face the eye, text >= 1.2 cm).
 */
import type { LayoutItem, V3 } from '../core/layoutTable';

/** Euler XYZ that turns local +Z toward the eye. */
export function faceEye(p: V3): V3 {
  const d = Math.hypot(p[0], p[1], p[2]);
  const n: V3 = [-p[0] / d, -p[1] / d, -p[2] / d];
  return [Math.atan2(-n[1], n[2]), Math.asin(n[0]), 0];
}

const T = 0.012;
const it = (id: string, kind: LayoutItem['kind'], pos: V3, size: V3, extra: Partial<LayoutItem> = {}): LayoutItem => ({ id, kind, pos, size, rot: faceEye(pos), ...extra });

export const COCKPIT_LAYOUT: LayoutItem[] = [
  // window on top (the glass display is drawn on it)
  it('window', 'window', [0, 0.27, -0.72], [0.56, 0.3, 0.04]),
  // camera monitor upper left, never over the switches
  it('monitor', 'screen', [-0.43, 0.07, -0.6], [0.2, 0.14, 0.03], { label: 'CAMERA', textH: T }),
  // mission objectives upper right
  it('objectives', 'screen', [0.43, 0.07, -0.6], [0.2, 0.14, 0.03], { label: 'MISSION', textH: T }),
  // three switches below the monitor, used left to right
  it('sw_power', 'switch', [-0.49, -0.09, -0.52], [0.04, 0.07, 0.04], { interact: true, label: 'POWER', textH: T }),
  it('sw_fuel', 'switch', [-0.43, -0.09, -0.53], [0.04, 0.07, 0.04], { interact: true, label: 'FUEL', textH: T }),
  it('sw_arm', 'switch', [-0.37, -0.09, -0.54], [0.04, 0.07, 0.04], { interact: true, label: 'ARM', textH: T }),
  // main flight screen in the centre, Flight Director strip under it
  it('screen', 'screen', [0, -0.07, -0.64], [0.4, 0.2, 0.03]),
  it('strip', 'screen', [0, -0.215, -0.6], [0.4, 0.035, 0.02]),
  // guarded IGNITION and STAGE on the right
  it('ignition', 'button', [0.37, -0.09, -0.53], [0.045, 0.045, 0.03], { interact: true, label: 'IGNITION', textH: T }),
  it('guard_ignition', 'guard', [0.37, -0.09, -0.53], [0.055, 0.06, 0.05], { interact: true, over: ['ignition'] }),
  it('stage', 'button', [0.46, -0.09, -0.51], [0.045, 0.045, 0.03], { interact: true, label: 'STAGE', textH: T }),
  it('guard_stage', 'guard', [0.46, -0.09, -0.51], [0.055, 0.06, 0.05], { interact: true, over: ['stage'] }),
  // throttle at the left hand, time-warp lever beside it
  it('throttle', 'lever', [-0.3, -0.3, -0.36], [0.05, 0.16, 0.06], { interact: true, label: 'THROTTLE', textH: T }),
  it('warp', 'lever', [-0.17, -0.3, -0.42], [0.04, 0.12, 0.05], { interact: true, label: 'WARP', textH: T }),
  // control stick at the right hand: upright, so its label is a separate plate
  { id: 'stick', kind: 'stick', pos: [0.3, -0.36, -0.32], rot: [0, 0, 0], size: [0.06, 0.16, 0.06], interact: true },
  it('stick_label', 'label', [0.3, -0.25, -0.45], [0.09, 0.022, 0.004], { label: 'STICK', textH: T }),
  // seat release: centre bottom, live only in ORBIT
  it('seat', 'handle', [0, -0.33, -0.42], [0.12, 0.04, 0.05], { interact: true, label: 'SEAT RELEASE', textH: T }),
];

export const cockpitItem = (id: string): LayoutItem => {
  const f = COCKPIT_LAYOUT.find((i) => i.id === id);
  if (!f) throw new Error(`cockpit layout: no item ${id}`);
  return f;
};
