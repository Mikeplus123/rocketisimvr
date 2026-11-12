/**
 * Launch complex LC-1 as seen in flight, built from the model kit (docs/STYLE.md):
 * concrete pad, flame trench running east, the fixed launch tower (lattice,
 * elevator, service levels) with the crew access arm and umbilical arms, the
 * launch mount with hold-down clamps and deluge "rainbirds" on the crawler,
 * lightning towers, floodlight masts, tank farm and the VAB with sliding doors
 * at the far end of the crawlerway.
 *
 * Pad frame: origin = centre of the mount deck (where the rocket stands),
 * x = east, y = up, z = south. The visible ground is GROUND_DROP below.
 */
import * as THREE from 'three';
import { Kit, trimBox } from '../kit/kit';
import { bevelBox, pipe, rawBox, xform } from '../parts/geo';
import { tileUV } from '../world/worldMaterials';
import { GROUND_DROP } from './frame';

/** Distance from the pad to the VAB door along the crawlerway (m). */
export const HANGAR_DISTANCE = 900;
const G = -GROUND_DROP;
const H = Math.PI / 2;
/** Tower centre and footprint (pad frame). The arms pivot on its south face. */
export const TOWER = { x: -2, z: -13, w: 6, face: -10 };
/** Elevator car centre (pad frame) and its half size. */
export const LIFT = { x: TOWER.x - 1.9, z: TOWER.z - 1.9, half: 0.95 };

export interface PadSite {
  /** Everything fixed to the ground. Positioned by the local frame every frame. */
  group: THREE.Group;
  /** Launch mount + crawler: slides along x during the rollout. */
  mobile: THREE.Group;
  crawler: THREE.Group;
  /** Umbilical arms (swing away at lift-off). */
  arms: THREE.Group[];
  crewArm: THREE.Group;
  /** Length of the crew arm from the tower face to the hatch (m). */
  crewReach: number;
  /** Walking level of the crew arm above the deck (m). */
  crewY: number;
  clamps: THREE.Group[];
  elevator: THREE.Group;
  /** Elevator floor height at the tower base. */
  liftBaseY: number;
  vabDoors: THREE.Group[];
  floods: THREE.SpotLight[];
  rolloutLight: THREE.PointLight;
  fires: THREE.Mesh;
  /** Deluge nozzles on the mount (pad frame). */
  deluge: Array<[number, number, number]>;
  towerHeight: number;
  towerX: number;
  /** 0 = at the hatch, 1 = swung away. */
  setCrewArm(k: number): void;
  setUmbilicals(k: number): void;
  /** 0 = holding the rocket, 1 = released. */
  setClamps(k: number): void;
  setVabDoors(k: number): void;
  /** Night lighting 0..1 (floodlights, work lights). */
  setNight(k: number): void;
}

const conc = (w: number, h: number, d: number) => tileUV(bevelBox(w, h, d), Math.max(1, Math.max(w, d) / 4), Math.max(1, Math.min(w, d) / 4));

function umbilicalArm(reach: number): THREE.Group {
  const k = new Kit();
  for (const x of [-0.6, 0.6]) {
    k.raw('paintGray', 0.22, 0.22, reach, x, 1.0, reach / 2).raw('paintGray', 0.22, 0.22, reach, x, 0, reach / 2);
    for (let z = 0.2; z < reach; z += 1.6) {
      k.raw('paintGray', 0.1, 1.0, 0.1, x, 0.5, z);
      if (z + 1.6 < reach) k.raw('paintGray', 0.08, 1.9, 0.08, x, 0.5, z + 0.8, { rx: Math.atan2(1.6, 1.0) });
    }
  }
  for (let z = 0.2; z < reach; z += 1.6) k.raw('paintGray', 1.2, 0.1, 0.1, 0, 1.0, z).raw('paintGray', 1.2, 0.1, 0.1, 0, 0, z);
  k.c('rubber', 0.15, 0.15, reach, -0.2, 0.3, reach / 2, { rx: H }, 10);
  k.c('brushedSteel', 0.1, 0.1, reach, 0.22, 0.3, reach / 2, { rx: H }, 10);
  k.c('safetyOrange', 0.105, 0.105, 0.3, 0.22, 0.3, reach * 0.4, { rx: H }, 10);
  k.t('trimGraphite', 'panel', 1.6, 1.6, 0.5, 0, 0.5, reach - 0.25);
  k.t('trim', 'hazard', 1.64, 0.2, 0.54, 0, 1.2, reach - 0.25);
  k.c('brushedSteel', 0.22, 0.22, 0.12, 0, 0.5, reach + 0.03, { rx: H }, 14);
  return k.done('umbilical-arm');
}

function crewAccessArm(reach: number): THREE.Group {
  const k = new Kit();
  const room = 2.4;
  k.t('trimGraphite', 'rib', 1.6, 0.08, reach, 0, -0.04, reach / 2);
  for (const x of [-0.86, 0.86]) {
    k.raw('paintGray', 0.14, 0.14, reach, x, -0.12, reach / 2).raw('paintGray', 0.14, 0.14, reach, x, 2.45, reach / 2);
    for (let z = 0.1; z < reach - room; z += 1.8) {
      k.raw('paintGray', 0.09, 2.55, 0.09, x, 1.16, z);
      k.raw('paintGray', 0.06, 3.1, 0.06, x, 1.16, z + 0.9, { rx: Math.atan2(1.8, 2.55) * (Math.round(z / 1.8) % 2 ? 1 : -1) });
    }
    k.rail(reach - room, x * 0.9, 0, (reach - room) / 2, H);
    k.raw('safetyYellow', 0.01, 0.12, reach - room, x * 0.92, 0.06, (reach - room) / 2);
    // white room at the hatch
    k.t('trim', 'panel', 0.06, 2.3, room, x * 0.98, 1.15, reach - room / 2);
    k.t('trim', 'orange', 0.07, 0.16, room, x, 1.0, reach - room / 2);
  }
  for (let z = 0.1; z < reach - room; z += 1.8) k.raw('paintGray', 1.72, 0.09, 0.09, 0, 2.45, z);
  k.b('enamelWhite', 1.86, 0.08, room, 0, 2.36, reach - room / 2);
  k.raw('ledStrip', 0.06, 0.03, room - 0.3, -0.5, 2.3, reach - room / 2).raw('ledStrip', 0.06, 0.03, room - 0.3, 0.5, 2.3, reach - room / 2);
  k.t('trim', 'hazard', 1.86, 0.14, 0.1, 0, 2.2, reach - room);
  k.raw('ledStrip', 0.03, 0.03, reach - room, -0.8, 0.02, (reach - room) / 2).raw('ledStrip', 0.03, 0.03, reach - room, 0.8, 0.02, (reach - room) / 2);
  k.text('CREW ACCESS', 0.22, 0.9, 1.6, reach - room / 2, H);
  k.text('CREW ACCESS', 0.22, -0.9, 1.6, reach - room / 2, -H);
  return k.done('crew-access-arm');
}

function clampJaw(): THREE.Group {
  const k = new Kit();
  k.b('safetyYellow', 0.55, 1.25, 0.5, 0, 0.62, 0.1).b('safetyYellow', 0.45, 0.28, 0.9, 0, 1.2, -0.42);
  k.c('darkMetal', 0.12, 0.12, 0.7, 0, 0.05, 0.1, { rz: H }, 10);
  k.t('trim', 'hazard', 0.57, 0.18, 0.52, 0, 0.3, 0.1);
  return k.done('clamp');
}

function crawlerTransporter(len: number, halfZ: number): THREE.Group {
  const c = new Kit();
  c.t('trimGray', 'panel', len, 2.2, 11.2, 0, -4.4, 0);
  c.b('graphite', len + 0.6, 0.4, 11.8, 0, -3.15, 0);
  for (const sz of [-1, 1]) {
    c.t('trim', 'hazard', len - 0.4, 0.4, 0.06, 0, -5.2, sz * 5.63);
    c.t('trim', 'stencil', 8, 0.5, 0.06, 0, -4.2, sz * 5.63);
    c.rail(len - 1, 0, -2.95, sz * 5.7, 0, 'safetyYellow');
  }
  for (const cx of [-len / 2 + 4.2, len / 2 - 4.2]) {
    for (const sz of [-1, 1]) {
      const cz = sz * (halfZ + 1.5);
      for (const dz of [-0.75, 0.75]) {
        c.add('rubber', bevelBox(7.6, 2.2, 1.2, 0.55), { x: cx, y: G + 1.12, z: cz + dz });
        for (const wx of [-3, -1.5, 0, 1.5, 3]) c.c('darkMetal', 0.42, 0.42, 1.24, cx + wx, G + 0.55, cz + dz, { rx: H }, 12);
        c.c('brushedSteel', 0.75, 0.75, 1.26, cx - 3.1, G + 1.12, cz + dz, { rx: H }, 14).c('brushedSteel', 0.75, 0.75, 1.26, cx + 3.1, G + 1.12, cz + dz, { rx: H }, 14);
      }
      c.b('graphite', 5.2, 0.8, 3.0, cx, G + 2.6, cz);
      c.c('brushedSteel', 0.55, 0.55, 2.4, cx, -5.2, cz * 0.6, {}, 16).b('graphite', 2.4, 0.7, Math.abs(cz) * 0.5 + 1.2, cx, -5.3, cz * 0.78);
    }
  }
  // operator cabs on two corners
  for (const [sx, sz] of [[1, 1], [-1, -1]]) {
    c.b('paintGray', 2.2, 2.0, 2.2, sx * (len / 2 - 0.6), -4.2, sz * 6.4);
    c.raw('glass', 2.24, 0.8, 1.9, sx * (len / 2 - 0.6), -3.9, sz * 6.42);
    c.raw('warnLight', 0.25, 0.2, 0.25, sx * (len / 2 - 0.6), -3.1, sz * 6.4);
  }
  for (const sx of [-1, 1]) for (const z of [-3, 0, 3]) c.raw('lampWarm', 0.12, 0.4, 0.9, sx * (len / 2 + 0.05), -4.2, z);
  return c.done('crawler');
}

/**
 * @param rocketHeight height of the rocket (m), so the tower is a bit taller
 * @param rocketRadius largest radius incl. boosters (m), so the arms reach it
 * @param crew hatch: walking level above the deck and the capsule radius there
 */
export function buildPadSite(rocketHeight: number, rocketRadius: number, crew?: { y: number; r: number }): PadSite {
  const group = new THREE.Group();
  group.name = 'pad-site';
  const s = new Kit();
  const flat = (mat: string, w: number, d: number, x: number, z: number, y: number, tile = 0) => {
    const g = xform(new THREE.PlaneGeometry(w, d), { rx: -H, x, y, z });
    s.add(mat, tile ? tileUV(g, w / tile, d / tile) : g);
  };
  // ------------------------------------------------------------ pad + trench
  s.add('concrete', tileUV(rawBox(170, 1.2, 170), 42, 42), { y: G - 0.55 });
  const wayLen = HANGAR_DISTANCE - 60;
  const wayX = -65 - wayLen / 2;
  s.add('concrete', tileUV(rawBox(wayLen, 1.2, 34), wayLen / 4, 8), { x: wayX, y: G - 0.58 });
  for (const z of [-9.5, 9.5]) flat('asphalt', wayLen + 60, 8, wayX + 30, z, G + 0.07, 3);
  for (const z of [-15.5, 15.5]) flat('lineYellow', wayLen, 0.4, wayX, z, G + 0.06);
  flat('black', 106, 13, 42, 0, G + 0.09);
  for (const sz of [-1, 1]) {
    s.add('concrete', conc(85, 4.4, 1.6), { x: 52.5, y: G + 2.2, z: sz * 7.3 });
    s.t('trim', 'hazard', 85, 0.3, 1.7, 52.5, G + 4.55, sz * 7.3);
    s.rail(84, 52.5, G + 4.7, sz * 7.9);
    s.add('concrete', conc(22, 4.2, 1.2), { x: 0, y: G + 2.1, z: sz * 7.0 });
  }
  // flame deflector: a steel wedge that turns the exhaust east into the trench
  s.raw('darkMetal', 16.6, 0.5, 12.8, 0, G + 2.45, 0, { rz: -0.3 });
  s.raw('brushedSteel', 16.6, 0.12, 4, 0, G + 2.78, 0, { rz: -0.3 });
  s.add('concrete', conc(3, 4.8, 12.8), { x: -9.6, y: G + 2.4 });
  for (const x of [-11, 11]) for (const z of [-6.9, 6.9]) s.add('concrete', conc(2.2, GROUND_DROP - 3, 2.2), { x, y: G + (GROUND_DROP - 3) / 2, z });

  // ------------------------------------------------- lightning + floodlights
  const mastH = Math.max(80, rocketHeight + 55);
  const masts: Array<[number, number]> = [[-62, -58], [66, -52], [-58, 74]];
  for (const [x, z] of masts) {
    s.add('concrete', conc(5, 1.4, 5), { x, y: G + 0.7, z });
    s.lattice('paintGray', x, z, 2.4, G + 1.4, G + mastH, 6, 0.3);
    s.c('enamelGrime', 0.1, 0.22, 16, x, G + mastH + 8, z, {}, 8).c('safetyOrange', 0.3, 0.3, 1.2, x, G + mastH + 0.6, z, {}, 8);
    s.raw('warnLight', 0.3, 0.3, 0.3, x, G + mastH + 16.2, z);
  }
  for (let i = 0; i < masts.length; i++) {
    const [ax, az] = masts[i];
    const [bx, bz] = masts[(i + 1) % masts.length];
    const top = G + mastH + 15.5;
    s.add('rubber', pipe([[ax, top, az], [(ax + bx) / 2, top - 9, (az + bz) / 2], [bx, top, bz]], 0.05, 16, 5));
  }
  const floods: THREE.SpotLight[] = [];
  const floodAt: Array<[number, number]> = [[-70, 60], [70, 62], [72, -66], [-74, -68]];
  for (const [x, z] of floodAt) {
    const ry = Math.atan2(-x, -z);
    s.add('concrete', conc(4, 1, 4), { x, y: G + 0.5, z });
    s.lattice('paintGray', x, z, 2.2, G + 1, G + 34, 4.125, 0.28);
    s.b('graphite', 6.4, 3.4, 0.7, x, G + 35.7, z, { ry });
    for (let i = 0; i < 12; i++) {
      s.raw('lampWarm', 1.2, 0.9, 0.12, x + Math.sin(ry) * 0.42 + Math.cos(ry) * (((i % 4) - 1.5) * 1.5), G + 34.6 + Math.floor(i / 4) * 1.1, z + Math.cos(ry) * 0.42 - Math.sin(ry) * (((i % 4) - 1.5) * 1.5), { ry });
    }
  }
  for (const [x, z] of [floodAt[0], floodAt[2]]) {
    const l = new THREE.SpotLight(0xdfe8ff, 0, 420, 0.52, 0.6, 2);
    l.position.set(x, G + 35.5, z);
    l.target.position.set(0, rocketHeight * 0.45, 0);
    group.add(l, l.target);
    floods.push(l);
  }
  // ----------------------------------------------- support buildings + tanks
  s.add('enamelGrime', xform(new THREE.SphereGeometry(9, 24, 16), { x: 58, y: G + 62, z: -30, s: [1, 0.72, 1] }));
  s.c('paintGray', 1.4, 2.2, 56, 58, G + 28, -30, {}, 12);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    s.c('paintGray', 0.3, 0.3, 58, 58 + Math.sin(a) * 7, G + 28, -30 + Math.cos(a) * 7, { rz: -Math.sin(a) * 0.07, rx: Math.cos(a) * 0.07 }, 8);
  }
  s.c('paintGray', 0.7, 0.7, 46, 35, G + 1.2, -30, { rz: H }, 12).c('accentBlue', 0.72, 0.72, 1.2, 40, G + 1.2, -30, { rz: H }, 12);
  s.c('paintGray', 0.7, 0.7, 22, 12, G + 1.2, -19.5, { rx: H }, 12);
  s.add('enamelGrime', xform(new THREE.SphereGeometry(8, 24, 16), { x: -52, y: G + 10, z: 62 }));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    s.c('paintGray', 0.25, 0.25, 9, -52 + Math.sin(a) * 6.5, G + 4.5, 62 + Math.cos(a) * 6.5, {}, 8);
  }
  for (const dz of [0, 9]) s.c('enamelGrime', 3.2, 3.2, 16, -28, G + 4.2, 66 + dz, { rz: H }, 20).c('safetyOrange', 3.23, 3.23, 0.8, -28, G + 4.2, 66 + dz, { rz: H }, 20);
  s.c('brushedSteel', 0.35, 0.35, 62, -40, G + 1.0, 31, { rx: H }, 10);
  s.t('trimGray', 'panel', 26, 7, 16, 46, G + 3.5, 70).b('graphite', 26.4, 0.6, 16.4, 46, G + 7.2, 70);
  s.t('trimGray', 'vent', 12, 4, 10, -70, G + 2, 30);

  // ---------------------------------------------------------------- the VAB
  const vx = -HANGAR_DISTANCE;
  s.add('concrete', tileUV(rawBox(200, 1.2, 150), 50, 37), { x: vx - 8, y: G - 0.6 });
  s.add('wall', tileUV(rawBox(1, 54, 60), 15, 14), { x: vx - 96, y: G + 27 });
  for (const sz of [-1, 1]) {
    s.add('wall', tileUV(rawBox(96, 54, 1), 24, 14), { x: vx - 48, y: G + 27, z: sz * 30 });
    s.add('wall', tileUV(rawBox(1, 54, 15), 4, 14), { x: vx, y: G + 27, z: sz * 22.5 });
    s.b('graphite', 1.4, 3, 15.2, vx + 0.1, G + 1.5, sz * 22.5);
    s.t('trim', 'orange', 1.2, 1.4, 15.2, vx + 0.05, G + 12, sz * 22.5);
    s.raw('graphite', 0.6, 46, 0.8, vx + 0.4, G + 23, sz * 15.2);
  }
  s.add('wall', tileUV(rawBox(1, 8, 30), 8, 2), { x: vx, y: G + 50, z: 0 });
  s.add('roof', tileUV(rawBox(98, 1, 62), 24, 15), { x: vx - 48, y: G + 54.5 });
  s.t('trim', 'hazard', 1.1, 1.0, 30, vx + 0.05, G + 46.5, 0);
  s.raw('enamelGrime', 0.1, 7.4, 14, vx + 0.56, G + 34, 22.5);
  s.add('emblem', new THREE.PlaneGeometry(13, 6.5), { x: vx + 0.63, y: G + 34, z: 22.5, ry: H });
  for (const z of [-10, 0, 10]) s.raw('lampWarm', 70, 0.3, 0.5, vx - 46, G + 50, z);
  s.t('trimGray', 'panel', 60, 16, 40, vx - 68, G + 8, -90).t('trimGray', 'panel', 40, 10, 30, vx + 12, G + 5, 110);
  const vabDoors: THREE.Group[] = [];
  for (const sz of [-1, 1]) {
    const d = new Kit();
    d.add('wall', tileUV(rawBox(0.8, 46, 15.2), 4, 12), { y: 0 });
    d.t('trim', 'hazard', 0.9, 1.2, 15.2, 0, -22.4, 0).raw('safetyYellow', 0.9, 46, 0.3, 0, 0, -sz * 7.5);
    const door = d.done('vab-door');
    door.position.set(vx + 1.2, G + 23, sz * 7.6);
    door.userData.side = sz;
    group.add(door);
    vabDoors.push(door);
  }
  const rolloutLight = new THREE.PointLight(0xfff0d8, 0, 500, 1.6);
  rolloutLight.position.set(vx + 60, G + 40, 46);
  group.add(rolloutLight);

  // ------------------------------------------------------------ launch tower
  const T = TOWER;
  const towerH = Math.max(30, Math.ceil((rocketHeight + 9) / 4) * 4);
  const crewY = Math.min(towerH - 3.5, crew ? crew.y : rocketHeight * 0.86);
  const liftBaseY = G + 0.5;
  s.add('concrete', conc(9.5, 0.5, 9.5), { x: T.x, y: G + 0.25, z: T.z });
  s.t('trim', 'hazard', 9.6, 0.1, 0.5, T.x, G + 0.5, T.z + 4.5);
  s.lattice('paintGray', T.x, T.z, T.w, G + 0.5, towerH, 4, 0.42);
  const armY = [rocketHeight * 0.3, rocketHeight * 0.62].filter((h, i, a) => h > 5 && h < crewY - 4 && (i === 0 || h - a[0] > 5));
  const levels = [crewY, ...armY];
  for (let y = 0; y < towerH - 2; y += 8) if (levels.every((l) => Math.abs(l - y) > 2.6)) levels.push(y);
  for (const y of levels) {
    s.t('trimGraphite', 'rib', 3.8, 0.08, 5.7, T.x + 0.95, y - 0.04, T.z);
    s.t('trimGraphite', 'rib', 1.9, 0.08, 3.8, T.x - 1.9, y - 0.04, T.z + 0.95);
    s.rail(5.6, T.x + 2.85, y, T.z, H).rail(3.7, T.x - 2.85, y, T.z + 0.95, H).rail(3.7, T.x + 0.95, y, T.z - 2.85);
    if (y !== crewY && !armY.includes(y)) s.rail(5.6, T.x, y, T.z + 2.85);
    else s.rail(1.9, T.x - 1.9, y, T.z + 2.85).rail(1.1, T.x + 2.3, y, T.z + 2.85);
    s.raw('lampWarm', 0.5, 0.1, 0.14, T.x + 2.7, y + 2.5, T.z + 2.7).raw('lampWarm', 0.14, 0.1, 0.5, T.x - 2.7, y + 2.5, T.z + 2.7);
  }
  s.b('graphite', T.w + 0.9, 0.5, T.w + 0.9, T.x, towerH + 0.25, T.z);
  for (const [dx, dz, w, d] of [[0, 3.1, 6.4, 0.12], [0, -3.1, 6.4, 0.12], [3.1, 0, 0.12, 6.4], [-3.1, 0, 0.12, 6.4]]) s.t('trim', 'orange', w, 1.0, d, T.x + dx, towerH - 0.6, T.z + dz);
  s.c('paintGray', 0.08, 0.22, 14, T.x, towerH + 7.5, T.z, {}, 8);
  for (const dz of [-2.6, 2.6]) s.raw('warnLight', 0.4, 0.4, 0.4, T.x, towerH + 0.7, T.z + dz);
  for (const dx of [-1, 1]) for (const dz of [-1, 1]) s.raw('graphite', 0.1, towerH - G, 0.1, LIFT.x + dx * 1.02, (towerH + G) / 2, LIFT.z + dz * 1.02);
  s.raw('graphite', 2.3, 0.5, 2.3, LIFT.x, towerH - 0.5, LIFT.z).c('rubber', 0.03, 0.03, towerH - G, LIFT.x, (towerH + G) / 2, LIFT.z, {}, 6);
  s.c('brushedSteel', 0.16, 0.16, towerH - G - 1, T.x + 3.35, (towerH + G) / 2, T.z + 3.35, {}, 10);
  s.c('rubber', 0.2, 0.2, towerH - G - 1, T.x + 3.35, (towerH + G) / 2, T.z + 2.7, {}, 10);
  s.raw('enamelGrime', 0.1, 3.6, 6.2, T.x + 3.3, towerH - 5, T.z);
  s.add('emblem', new THREE.PlaneGeometry(6, 3), { x: T.x + 3.37, y: towerH - 5, z: T.z, ry: H });
  s.text('LC-1', 1.4, T.x, towerH - 9, T.z + 3.25, 0, '#f1f1ec');

  const fixed = s.done('pad-fixed');
  fixed.traverse((o) => {
    o.castShadow = false;
    o.receiveShadow = true;
  });
  group.add(fixed);

  // elevator car
  const car = new Kit();
  car.t('trimGraphite', 'rib', 1.9, 0.08, 1.9, 0, -0.04, 0).raw('graphite', 1.95, 0.08, 1.95, 0, 2.34, 0);
  for (const dx of [-1, 1]) for (const dz of [-1, 1]) car.raw('graphite', 0.07, 2.36, 0.07, dx * 0.92, 1.17, dz * 0.92);
  car.add('chainlink', tileUV(new THREE.PlaneGeometry(1.84, 2.3), 4, 5), { y: 1.15, z: -0.93 });
  car.add('chainlink', tileUV(new THREE.PlaneGeometry(1.84, 2.3), 4, 5), { x: -0.93, y: 1.15, ry: H });
  car.raw('ledStrip', 1.2, 0.03, 0.08, 0, 2.28, 0).t('trim', 'hazard', 1.9, 0.03, 0.14, 0, 0.012, 0.88).t('trim', 'hazard', 0.14, 0.03, 1.9, 0.88, 0.012, 0);
  car.b('graphite', 0.3, 0.42, 0.12, -0.6, 1.25, -0.86).raw('screen', 0.2, 0.1, 0.02, -0.6, 1.36, -0.79).raw('warnLight', 0.07, 0.07, 0.03, -0.6, 1.18, -0.79);
  const elevator = car.done('tower-elevator');
  elevator.position.set(LIFT.x, liftBaseY, LIFT.z);
  group.add(elevator);

  // arms: pivot on the tower's south face, on the rocket's axis
  const arms: THREE.Group[] = [];
  const reach = Math.max(2, -T.face - rocketRadius * 0.6 - 0.1);
  for (const y of armY) {
    const arm = umbilicalArm(reach);
    arm.position.set(0, y, T.face);
    group.add(arm);
    arms.push(arm);
  }
  const crewReach = -T.face - (crew ? crew.r : rocketRadius * 0.6) - 0.05;
  const crewArm = crewAccessArm(crewReach);
  crewArm.position.set(0, crewY, T.face);
  group.add(crewArm);

  // ------------------------------------------------ launch mount (on crawler)
  const mobile = new THREE.Group();
  mobile.name = 'launch-mount';
  const m = new Kit();
  const hole = Math.max(3.3, rocketRadius + 0.5);
  const hx = 12;
  const hz = 8;
  const deck = (xa: number, xb: number, za: number, zb: number) => {
    m.t('trimGraphite', 'panel', xb - xa, 2.9, zb - za, (xa + xb) / 2, -1.55, (za + zb) / 2);
    m.raw('darkMetal', xb - xa - 0.1, 0.1, zb - za - 0.1, (xa + xb) / 2, -0.05, (za + zb) / 2);
  };
  deck(-hx, -hole, -hz, hz);
  deck(hole, hx, -hz, hz);
  deck(-hole, hole, -hz, -hole);
  deck(-hole, hole, hole, hz);
  for (let i = 0; i < 4; i++) m.add('trim', xform(trimBox(hole * 2 + 1.2, 0.06, 0.6, 'hazard'), { y: 0.03, z: hole + 0.3 }).rotateY(i * H));
  for (const sz of [-1, 1]) {
    m.t('trim', 'hazard', hx * 2, 0.4, 0.1, 0, -0.25, sz * (hz + 0.02)).t('trim', 'stencil', 8, 0.5, 0.1, 0, -1.4, sz * (hz + 0.03));
    m.rail(hx * 2 - 0.4, 0, 0, sz * (hz - 0.1));
    // deluge header with two rainbirds per side
    m.c('paintGray', 0.18, 0.18, hx * 2 - 3, 0, 0.3, sz * (hz - 1.1), { rz: H }, 10).c('accentBlue', 0.19, 0.19, 0.5, -hx + 3, 0.3, sz * (hz - 1.1), { rz: H }, 10);
  }
  for (const sx of [-1, 1]) m.rail(hz * 2 - 0.4, sx * (hx - 0.1), 0, 0, H);
  const deluge: Array<[number, number, number]> = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (hole + 2.4);
    const z = sz * (hz - 1.1);
    m.c('brushedSteel', 0.16, 0.16, 2.4, x, 1.4, z, {}, 10).c('brushedSteel', 0.34, 0.14, 0.5, x, 2.8, z, { rz: sx * 0.5, rx: -sz * 0.5 }, 12);
    m.c('safetyOrange', 0.19, 0.19, 0.16, x, 0.9, z, {}, 10);
    deluge.push([x, 3.0, z]);
  }
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * H;
    const d = hole + 0.95;
    m.b('graphite', 1.1, 0.5, 1.3, Math.sin(a) * d, 0.25, Math.cos(a) * d, { ry: a });
  }
  // tail service masts and service cabinets
  m.t('trimGray', 'vent', 1.4, 2.4, 1.0, -hole - 1.2, 1.2, 0).c('rubber', 0.1, 0.1, 1.6, -hole - 0.3, 1.9, 0, { rz: 1.1 }, 8);
  m.t('trimGray', 'vent', 2.5, 1.8, 1.5, hx - 2.4, 0.9, -hz + 3.2).t('trimGraphite', 'panel', 2, 1.5, 2.5, -hx + 2.2, 0.75, hz - 3.4);
  mobile.add(m.done('mount'));
  const clamps: THREE.Group[] = [];
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * H;
    const d = hole + 0.95;
    const jaw = clampJaw();
    jaw.position.set(Math.sin(a) * d, 0.5, Math.cos(a) * d);
    jaw.rotation.order = 'YXZ';
    jaw.rotation.y = a;
    mobile.add(jaw);
    clamps.push(jaw);
  }
  const crawler = crawlerTransporter(hx * 2 - 1.5, hz);
  mobile.add(crawler);
  group.add(mobile);

  // ------------------------------------------- the dark land: scattered fires
  const fg: THREE.BufferGeometry[] = [];
  let seed = 31;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 90; i++) {
    const a = rnd() * Math.PI * 2;
    const d = 350 + rnd() ** 1.6 * 9000;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    if (x < -40 && Math.abs(z) < 120 && x > -1100) continue;
    const size = 2 + rnd() * 5 + d * 0.0022;
    fg.push(xform(new THREE.ConeGeometry(size, size * (1.2 + rnd() * 1.5), 5, 1), { x, y: G + size * 0.5 - (d * d) / 12_742_000, z }));
  }
  const fk = new Kit();
  for (const g of fg) fk.add('x', g);
  const fires = new THREE.Mesh(fk.g.merged().get('x'), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 0.9, 0.16), fog: false }));
  fires.frustumCulled = false;
  fires.visible = false;
  group.add(fires);

  const site: PadSite = {
    group, mobile, crawler, arms, crewArm, crewReach, crewY, clamps, elevator, liftBaseY, vabDoors, floods, rolloutLight, fires, deluge,
    towerHeight: towerH, towerX: T.x,
    setCrewArm: (k) => (crewArm.rotation.y = k * 1.45),
    setUmbilicals: (k) => arms.forEach((arm, i) => (arm.rotation.y = -k * (1.3 + i * 0.12))),
    setClamps: (k) => clamps.forEach((c) => (c.rotation.x = k * 0.95)),
    setVabDoors: (k) => vabDoors.forEach((d) => (d.position.z = (d.userData.side as number) * (7.6 + k * 15.4))),
    setNight: (k) => {
      floods.forEach((l) => (l.intensity = 26000 * k));
      fires.visible = k > 0.01;
    },
  };
  return site;
}
