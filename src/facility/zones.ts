/**
 * Zones = the lighting / visibility unit of the facility. Every room, hallway
 * and the VAB is one zone with its own ambient level, bounce tint and a list
 * of practical lights. The light rig (world/lightRig.ts) only ever switches on
 * the lights of the zone the player is in and of zones seen through an open
 * doorway, so no light can reach a room through a wall.
 *
 * Light units are physical (three r155+): candela for spots, with decay 2.
 * Rule of thumb used for tuning: illuminance E = cd / d^2; E ~ 2 reads as
 * "well lit", E ~ 0.3 as "dim".
 */
import * as THREE from 'three';
import { ROOMS, WORKBENCH } from './layout';

export interface LightDef {
  /** 'key' = the shadow-casting ceiling light of a zone; 'accent' = small practical, no shadow, aimed at the floor. */
  kind: 'key' | 'accent';
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  color: number;
  cd: number;
  /** Cone half-angle (rad). */
  angle: number;
  range: number;
  /** When it burns: with power, without (emergency), or always (battery / window light). */
  when: 'lit' | 'dark' | 'always';
  /** > 0: slow breathing / flicker amount. */
  pulse?: number;
  /** Own circuit (default: the zone's lighting). */
  circuit?: string;
}

export interface Zone {
  id: string;
  name: string;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Floor height and room height. */
  y0: number;
  h: number;
  /** Circuit id, 'gen' (anything while the generator runs) or 'none' (never powered). */
  power: string;
  /** Hemisphere fill while dark / lit (keeps dark rooms from being pure black). */
  amb: [number, number];
  ambColor: [number, number];
  /** Average wall colour (flashlight bounce). */
  tint: number;
  lights: LightDef[];
}

/** Ceiling key light pointing straight down. */
export function key(x: number, y: number, z: number, cd: number, color: number, angle = 1.05, when: LightDef['when'] = 'lit'): LightDef {
  return { kind: 'key', x, y, z, tx: x, ty: 0, tz: z, color, cd, angle, range: y * 2.6 + 6, when };
}

/** Small practical light aimed at a point (keep the cone on the floor / a bench: accents cast no shadow). */
export function accent(
  x: number, y: number, z: number, tx: number, ty: number, tz: number, cd: number, color: number,
  when: LightDef['when'] = 'dark', angle = 0.8, pulse = 0,
): LightDef {
  const range = Math.hypot(tx - x, ty - y, tz - z) * 1.5 + 1.5;
  return { kind: 'accent', x, y, z, tx, ty, tz, color, cd, angle, range, when, pulse };
}

const RED = 0xff2a14;
const WARM = 0xffe2bd;
const COOL = 0xdfeaff;
const SODIUM = 0xffb764;
const AURORA = 0x7fe0b4;

function vabLights(): LightDef[] {
  const out: LightDef[] = [];
  // red emergency strips along both long walls and the back wall (battery backed)
  for (const sx of [-1, 1]) for (let z = -36; z <= 48; z += 12) out.push(accent(sx * 29.3, 3.1, z, sx * 25.5, 0, z, 34, RED, 'dark', 0.95, 0.25));
  for (let x = -24; x <= 24; x += 12) out.push(accent(x, 3.1, -47.3, x, 0, -43.5, 34, RED, 'dark', 0.95, 0.25));
  // the repair workbench's clamp lamp (Workbench circuit)
  const c = Math.cos(WORKBENCH.yaw);
  const sn = Math.sin(WORKBENCH.yaw);
  const w = (x: number, z: number): [number, number] => [WORKBENCH.x + x * c + z * sn, WORKBENCH.z - x * sn + z * c];
  const [lx, lz] = w(0.4, -0.09);
  const [ax, az] = w(0.1, 0.2);
  out.push({ ...accent(lx, 1.58, lz, ax, 0.95, az, 16, WARM, 'always', 0.95), circuit: 'workbench' });
  return out;
}

const r = ROOMS;

export const ZONES: Zone[] = [
  {
    id: 'vab', name: 'VEHICLE ASSEMBLY BUILDING', x0: -30, x1: 30, z0: -48, z1: 48, y0: 0, h: 54, power: 'vabLights',
    amb: [0.07, 0.9], ambColor: [0x93b4c6, 0xe2eeff], tint: 0xc8ccd0, lights: vabLights(),
  },
  {
    id: 'power', name: r.power.name, x0: r.power.x0, x1: r.power.x1, z0: r.power.z0, z1: r.power.z1, y0: 0, h: r.power.h, power: 'gen',
    amb: [0.06, 0.2], ambColor: [0xb49a90, 0xffe9d0], tint: 0xb9bcbe,
    lights: [
      key(36, 4.6, 24, 190, WARM, 1.15),
      accent(40.9, 3.3, 24.5, 39.6, 0, 24.5, 26, 0xffd9a0, 'lit', 0.7),
      // emergency: red strip over the door, amber glow of the dead panel's battery LEDs
      accent(30.9, 4.4, 24, 33.5, 0, 24, 40, RED, 'dark', 0.85, 0.25),
      accent(41.2, 2.9, 24.5, 39.8, 0, 24.5, 9, 0xffa040, 'dark', 0.7, 0.5),
      accent(38.6, 4.4, 28.2, 38.6, 0, 26.6, 14, RED, 'dark', 0.7, 0.15),
    ],
  },
  {
    id: 'lab', name: r.lab.name, x0: r.lab.x0, x1: r.lab.x1, z0: r.lab.z0, z1: r.lab.z1, y0: 0, h: r.lab.h, power: 'lab',
    amb: [0.06, 0.2], ambColor: [0x9fb6d0, 0xeaf1ff], tint: 0xd6d6cf,
    lights: [
      key(39, 11.2, 0, 900, COOL, 1.0),
      // bench task lights (warm) against the cold room light, monitor glow, cryo corner
      accent(36.5, 2.5, -9.6, 36.5, 0.9, -10.2, 12, WARM, 'lit', 0.8),
      accent(41.5, 2.5, -9.6, 41.5, 0.9, -10.2, 12, WARM, 'lit', 0.8),
      accent(36.5, 2.5, 9.6, 36.5, 0.9, 10.2, 12, WARM, 'lit', 0.8),
      accent(41.5, 2.5, 9.6, 41.5, 0.9, 10.2, 12, WARM, 'lit', 0.8),
      accent(46, 4.2, -7.4, 46.2, 0, -7.6, 30, 0x8fd0ff, 'lit', 0.6),
      accent(45.6, 5.0, 5, 45.6, 0, 5, 40, 0xffc27a, 'lit', 0.55),
      // dark: emergency strip, cold aurora light through the high north window, blinking cryo alarm
      accent(30.9, 10.4, 0, 35, 0, 0, 260, RED, 'dark', 0.6, 0.25),
      accent(39, 9.6, -10.4, 39, 0, -5.5, 190, AURORA, 'always', 0.55, 0.35),
      accent(46.6, 2.6, -7.4, 45.6, 0, -6.4, 10, 0xffa030, 'dark', 0.8, 1),
    ],
  },
  {
    id: 'warehouse', name: r.warehouse.name, x0: r.warehouse.x0, x1: r.warehouse.x1, z0: r.warehouse.z0, z1: r.warehouse.z1, y0: 0, h: r.warehouse.h, power: 'warehouse',
    amb: [0.06, 0.18], ambColor: [0x9fb0c0, 0xffe6c4], tint: 0xc4c6c4,
    lights: [
      key(-40, 11.2, -24, 900, SODIUM, 1.02),
      accent(-45, 6.5, -30, -45, 0, -30, 70, SODIUM, 'lit', 0.6),
      accent(-35, 6.5, -17, -35, 0, -17, 70, SODIUM, 'lit', 0.6),
      accent(-30.9, 10.4, -24, -35, 0, -24, 260, RED, 'dark', 0.6, 0.25),
      accent(-40, 9.8, -35.4, -40, 0, -30.5, 190, AURORA, 'always', 0.55, 0.35),
    ],
  },
  {
    id: 'bunker', name: r.bunker.name, x0: r.bunker.x0, x1: r.bunker.x1, z0: r.bunker.z0, z1: r.bunker.z1, y0: 0, h: r.bunker.h, power: 'bunker',
    amb: [0.05, 0.16], ambColor: [0xa0a8b0, 0xeef2f6], tint: 0x9a9a96,
    lights: [
      key(-37, 10.2, 12, 760, 0xf2f4ff, 1.0),
      accent(-33.2, 2.6, 9, -33.2, 0.9, 9, 14, WARM, 'lit', 0.8),
      accent(-30.9, 10.4, 12, -34.5, 0, 12, 240, RED, 'dark', 0.6, 0.25),
      accent(-40, 3.4, 12, -40, 0, 12, 12, 0xffa030, 'dark', 0.8, 1),
    ],
  },
];

/** Zone containing a point (rooms before the VAB; `y` = feet height). */
export function zoneAt(x: number, z: number, y = 0): Zone | null {
  let vab: Zone | null = null;
  for (const zn of ZONES) {
    if (x < zn.x0 || x > zn.x1 || z < zn.z0 || z > zn.z1) continue;
    if (y < zn.y0 - 1.2 || y > zn.y0 + zn.h) continue;
    if (zn.id === 'vab') vab = zn;
    else return zn;
  }
  return vab;
}

export function zoneById(id: string): Zone | undefined {
  return ZONES.find((z) => z.id === id);
}

// ---------------------------------------------------------------- emissives
/** Fixture materials whose glow follows the zone's power (ceiling panels, monitors, lamp heads). */
interface Glow {
  mat: THREE.MeshStandardMaterial;
  max: number;
  when: LightDef['when'];
}
const glows = new Map<string, Glow[]>();
const glowCache = new Map<string, THREE.MeshStandardMaterial>();

export function zoneGlow(zoneId: string, color: number, max = 2.4, when: LightDef['when'] = 'lit'): THREE.MeshStandardMaterial {
  const k = `${zoneId}|${color}|${max}|${when}`;
  let mat = glowCache.get(k);
  if (!mat) {
    const dark = new THREE.Color(color).multiplyScalar(0.12);
    mat = new THREE.MeshStandardMaterial({ color: dark, emissive: color, emissiveIntensity: 0, roughness: 0.5 });
    glowCache.set(k, mat);
    let list = glows.get(zoneId);
    if (!list) glows.set(zoneId, (list = []));
    list.push({ mat, max, when });
  }
  return mat;
}

/** Called by the light rig: `lit` 0..1 for the zone. */
export function applyZoneGlow(zoneId: string, lit: number, pulse: number): void {
  const list = glows.get(zoneId);
  if (!list) return;
  for (const g of list) g.mat.emissiveIntensity = g.max * (g.when === 'lit' ? lit : g.when === 'dark' ? (1 - lit) * pulse : 1);
}
