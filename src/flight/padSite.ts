/**
 * The launch site as seen in flight: concrete pad with a flame trench, the
 * mobile launch platform with its umbilical tower (it rolls out with the
 * rocket), the crawler underneath, lightning masts, tanks and the hangar in
 * the distance.
 *
 * Pad frame: origin = centre of the platform deck (where the rocket stands),
 * x = east, y = up, z = south. The visible ground is GROUND_DROP below.
 */
import * as THREE from 'three';
import { GeoBatch, box, cyl, xform } from '../parts/geo';
import { tileUV, worldMaterial } from '../world/worldMaterials';
import { GROUND_DROP } from './frame';

/** Distance from the pad to the hangar door along the crawlerway (m). */
export const HANGAR_DISTANCE = 900;
const G = -GROUND_DROP;

export interface PadSite {
  /** Everything fixed to the ground. Positioned by the local frame every frame. */
  group: THREE.Group;
  /** Platform + tower + crawler: slides along x during the rollout. */
  mobile: THREE.Group;
  crawler: THREE.Group;
  /** Swing arms: rotate away from the rocket before lift-off. */
  arms: THREE.Group[];
  towerHeight: number;
  /** Places on the tower where steam / lights go. */
  towerX: number;
}

function lattice(b: GeoBatch, mat: string, x: number, z: number, w: number, y0: number, y1: number, step: number): void {
  const hw = w / 2;
  for (const [dx, dz] of [[-hw, -hw], [hw, -hw], [-hw, hw], [hw, hw]]) {
    b.add(mat, xform(box(0.36, y1 - y0, 0.36), { x: x + dx, y: (y0 + y1) / 2, z: z + dz }));
  }
  let flip = 1;
  for (let y = y0 + step; y <= y1 + 0.01; y += step) {
    b.add(mat, xform(box(w, 0.18, 0.18), { x, y, z: z - hw }));
    b.add(mat, xform(box(w, 0.18, 0.18), { x, y, z: z + hw }));
    b.add(mat, xform(box(0.18, 0.18, w), { x: x - hw, y, z }));
    b.add(mat, xform(box(0.18, 0.18, w), { x: x + hw, y, z }));
    const len = Math.hypot(w, step);
    const a = Math.atan2(w, step);
    for (const dz of [-hw, hw]) b.add(mat, xform(box(0.12, len, 0.12), { x, y: y - step / 2, z: z + dz, rz: flip * a }));
    for (const dx of [-hw, hw]) b.add(mat, xform(box(0.12, len, 0.12), { x: x + dx, y: y - step / 2, z, rx: flip * a }));
    flip = -flip;
  }
}

/**
 * @param rocketHeight height of the rocket (m), so the tower is a bit taller
 * @param rocketRadius largest radius incl. boosters (m), so the arms reach it
 */
export function buildPadSite(rocketHeight: number, rocketRadius: number): PadSite {
  const group = new THREE.Group();
  group.name = 'pad-site';

  // ------------------------------------------------------------ static pad
  const s = new GeoBatch();
  const flat = (mat: string, w: number, d: number, x: number, z: number, y: number, tile = 0) => {
    const g = xform(new THREE.PlaneGeometry(w, d), { rx: -Math.PI / 2, x, y, z });
    s.add(mat, tile ? tileUV(g, w / tile, d / tile) : g);
  };
  // apron around the pad and the crawlerway back to the hangar
  s.add('padConcrete', xform(box(170, 1.2, 170), { y: G - 0.55 }));
  flat('apron', 150, 150, 0, 0, G + 0.07, 6);
  const wayLen = HANGAR_DISTANCE - 60;
  s.add('padConcrete', xform(box(wayLen, 1.2, 34), { x: -85 - wayLen / 2 + 20, y: G - 0.58 }));
  for (const z of [-9.5, 9.5]) flat('apron', wayLen, 9, -85 - wayLen / 2 + 20, z, G + 0.04, 6);
  for (const z of [-15.5, 15.5]) flat('lineYellow', wayLen, 0.5, -85 - wayLen / 2 + 20, z, G + 0.06);
  // flame trench running north - south under the platform
  flat('black', 13, 150, 0, 0, G + 0.1);
  for (const sx of [-1, 1]) {
    s.add('padConcrete', xform(box(1.6, 4.4, 150), { x: sx * 7.3, y: G + 2.2 }));
    s.add('hazard', tileUV(xform(box(1.7, 0.5, 150), { x: sx * 7.3, y: G + 4.4 }), 2, 110));
  }
  // flame deflector: an inverted V splitting the exhaust north and south
  for (const sz of [-1, 1]) {
    s.add('steel', xform(box(12.8, 0.5, 9), { y: G + 2.4, z: sz * 3.6, rx: sz * -0.62 }));
  }
  s.add('darkMetal', xform(box(12.8, 0.6, 1.2), { y: G + 4.9 }));
  // pedestals carrying the platform
  for (const x of [-13, 6.5]) {
    for (const z of [-6.5, 6.5]) s.add('padConcrete', xform(box(2.2, GROUND_DROP - 3, 2.2), { x: x < 0 ? x : 9.6, y: G + (GROUND_DROP - 3) / 2, z }));
  }
  for (const z of [-6.5, 6.5]) s.add('padConcrete', xform(box(2.2, GROUND_DROP - 3, 2.2), { x: -9.6, y: G + (GROUND_DROP - 3) / 2, z }));
  // lightning masts with catenary wires
  const mastH = Math.max(80, rocketHeight + 55);
  const masts: Array<[number, number]> = [[-62, -58], [66, -52], [-58, 74]];
  for (const [x, z] of masts) {
    s.add('distantGrey', xform(cyl(0.5, 1.5, mastH, 10), { x, y: G + mastH / 2, z }));
    s.add('distantWhite', xform(cyl(0.12, 0.3, 14, 6), { x, y: G + mastH + 7, z }));
    s.add('padConcrete', xform(box(5, 1.4, 5), { x, y: G + 0.7, z }));
  }
  // flood-light towers
  for (const [x, z] of [[-70, 60], [70, 62], [72, -66], [-74, -68]] as Array<[number, number]>) {
    lattice(s, 'beam', x, z, 2.4, G, G + 34, 4.25);
    s.add('beamDark', xform(box(6, 3, 0.8), { x, y: G + 35.5, z, ry: Math.atan2(-x, -z) }));
    s.add('lampGlow', xform(box(5.4, 2.4, 0.2), { x: x - Math.sign(x) * 0.5, y: G + 35.5, z: z - Math.sign(z) * 0.5, ry: Math.atan2(-x, -z) }));
  }
  // sound-suppression water tower
  s.add('distantWhite', xform(new THREE.SphereGeometry(9, 24, 16), { x: 58, y: G + 62, z: -8, s: [1, 0.72, 1] }));
  s.add('distantGrey', xform(cyl(1.4, 2.2, 56, 12), { x: 58, y: G + 28, z: -8 }));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    s.add('distantGrey', xform(cyl(0.3, 0.3, 58, 8), { x: 58 + Math.sin(a) * 7, y: G + 28, z: -8 + Math.cos(a) * 7, rz: -Math.sin(a) * 0.07, rx: Math.cos(a) * 0.07 }));
  }
  s.add('blue', xform(cyl(0.7, 0.7, 50, 12), { rz: Math.PI / 2, x: 33, y: G + 1.2, z: -8 }));
  // propellant farm: liquid oxygen sphere, kerosene tanks, pipe run to the pad
  s.add('distantWhite', xform(new THREE.SphereGeometry(8, 24, 16), { x: -52, y: G + 10, z: 62 }));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    s.add('beam', xform(cyl(0.25, 0.25, 9, 8), { x: -52 + Math.sin(a) * 6.5, y: G + 4.5, z: 62 + Math.cos(a) * 6.5 }));
  }
  for (const dx of [0, 9]) s.add('distantWhite', xform(cyl(3.2, 3.2, 16, 20), { rz: Math.PI / 2, x: -28 + dx * 0 , y: G + 4.2, z: 66 + dx }));
  s.add('steel', xform(cyl(0.35, 0.35, 62, 10), { rx: Math.PI / 2, x: -40, y: G + 1.0, z: 31 }));
  s.add('steel', xform(cyl(0.35, 0.35, 34, 10), { rz: Math.PI / 2, x: -23, y: G + 1.0, z: 0.5 }));
  // blockhouse + small buildings
  s.add('distantWhite', xform(box(26, 7, 16), { x: 46, y: G + 3.5, z: 70 }));
  s.add('distantGrey', xform(box(12, 4, 10), { x: -70, y: G + 2, z: 30 }));
  // the hangar at the far end of the crawlerway (door faces east, towards the pad)
  const hx = -HANGAR_DISTANCE - 48;
  s.add('wall', tileUV(xform(box(96, 54, 60), { x: hx, y: G + 27 }), 24, 14));
  s.add('black', xform(box(0.6, 46, 46), { x: hx + 48.1, y: G + 23 }));
  s.add('craneYellow', xform(box(0.8, 1.2, 50), { x: hx + 48.3, y: G + 46.6 }));
  s.add('wallBase', xform(box(96.4, 3, 60.4), { x: hx, y: G + 1.5 }));
  s.add('distantWhite', xform(box(60, 16, 40), { x: hx - 20, y: G + 8, z: -90 }));
  s.add('distantGrey', xform(box(40, 10, 30), { x: hx + 60, y: G + 5, z: 110 }));
  s.add('padConcrete', xform(box(200, 1.2, 150), { x: hx + 40, y: G - 0.6 }));
  const fixed = s.build(worldMaterial, true);
  fixed.traverse((o) => {
    o.castShadow = false;
    o.receiveShadow = true;
  });
  group.add(fixed);

  // ----------------------------------------------- mobile launch platform
  const mobile = new THREE.Group();
  mobile.name = 'mobile-launcher';
  const m = new GeoBatch();
  const hole = Math.max(3.3, rocketRadius + 0.5);
  const x0 = -15;
  const x1 = 9.6;
  const hz = 8;
  const deck = (xa: number, xb: number, za: number, zb: number) => {
    m.add('beamDark', xform(box(xb - xa, 2.9, zb - za), { x: (xa + xb) / 2, y: -1.55, z: (za + zb) / 2 }));
    m.add('grating', xform(box(xb - xa, 0.1, zb - za), { x: (xa + xb) / 2, y: -0.05, z: (za + zb) / 2 }));
  };
  deck(x0, -hole, -hz, hz);
  deck(hole, x1, -hz, hz);
  deck(-hole, hole, -hz, -hole);
  deck(-hole, hole, hole, hz);
  // hazard frame around the flame hole and the deck edge
  for (let i = 0; i < 4; i++) {
    m.add('hazard', tileUV(xform(box(hole * 2 + 1.2, 0.06, 0.6), { y: 0.03, z: hole + 0.3 }).rotateY((i * Math.PI) / 2), hole * 2, 0.6));
  }
  m.add('hazard', tileUV(xform(box(x1 - x0, 0.4, 0.1), { x: (x0 + x1) / 2, y: -0.25, z: hz + 0.02 }), 30, 0.5));
  m.add('hazard', tileUV(xform(box(x1 - x0, 0.4, 0.1), { x: (x0 + x1) / 2, y: -0.25, z: -hz - 0.02 }), 30, 0.5));
  // hold-down posts around the hole
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const d = hole + 0.9;
    m.add('craneYellow', xform(box(0.9, 1.3, 0.9), { x: Math.sin(a) * d, y: 0.65, z: Math.cos(a) * d }));
    m.add('beamDark', xform(box(1.05, 0.14, 1.05), { x: Math.sin(a) * d, y: 1.37, z: Math.cos(a) * d }));
  }
  // umbilical tower on the west side of the deck
  const tx = -11.2;
  const towerH = Math.max(30, Math.ceil((rocketHeight + 9) / 4) * 4);
  lattice(m, 'towerSteel', tx, 0, 5, 0, towerH, 4);
  for (let y = 8; y < towerH; y += 8) m.add('grating', xform(box(4.7, 0.1, 4.7), { x: tx, y, z: 0 }));
  m.add('beamDark', xform(box(5.8, 0.6, 5.8), { x: tx, y: towerH + 0.3, z: 0 }));
  m.add('distantGrey', xform(cyl(0.12, 0.3, 16, 8), { x: tx, y: towerH + 8.6, z: 0 }));
  m.add('beacon', xform(cyl(0.3, 0.3, 0.5, 12), { x: tx, y: towerH + 0.85, z: 2.4 }));
  m.add('beacon', xform(cyl(0.3, 0.3, 0.5, 12), { x: tx, y: towerH + 0.85, z: -2.4 }));
  // elevator shaft + cable trunk + service boxes
  m.add('crateGrey', xform(box(1.8, towerH - 1, 1.8), { x: tx - 1.2, y: towerH / 2, z: -1.2 }));
  m.add('black', xform(cyl(0.22, 0.22, towerH, 10), { x: tx + 2.3, y: towerH / 2, z: 2.3 }));
  m.add('crateBlue', xform(box(3, 2.2, 2.4), { x: -4.6 - hole * 0.2, y: 1.1, z: -6.2 }));
  m.add('crateGrey', xform(box(2.2, 1.6, 3.2), { x: 6.2, y: 0.8, z: 5.6 }));
  const mob = m.build(worldMaterial, true);
  mobile.add(mob);

  // swing arms: pivot on the tower's east face, reach to the rocket's skin
  const arms: THREE.Group[] = [];
  const reach = Math.max(1.5, -tx - 2.5 - rocketRadius * 0.55);
  const armHeights = [Math.min(towerH - 4, rocketHeight * 0.45), Math.min(towerH - 2, rocketHeight * 0.86)].filter((h, i, a) => h > 5 && (i === 0 || h - a[0] > 5));
  for (const h of armHeights) {
    const arm = new THREE.Group();
    const a = new GeoBatch();
    a.add('towerSteel', xform(box(reach, 0.5, 0.5), { x: reach / 2, y: 0.6, z: -0.7 }));
    a.add('towerSteel', xform(box(reach, 0.5, 0.5), { x: reach / 2, y: 0.6, z: 0.7 }));
    a.add('grating', xform(box(reach, 0.08, 1.5), { x: reach / 2, y: 0.34 }));
    a.add('craneYellow', xform(box(reach, 0.08, 0.08), { x: reach / 2, y: 1.5, z: 0.72 }));
    a.add('craneYellow', xform(box(reach, 0.08, 0.08), { x: reach / 2, y: 1.5, z: -0.72 }));
    a.add('black', xform(cyl(0.16, 0.16, reach, 8), { rz: Math.PI / 2, x: reach / 2, y: 0.15, z: 0.2 }));
    a.add('crateGrey', xform(box(1.0, 1.4, 1.7), { x: reach - 0.5, y: 0.9 }));
    arm.add(a.build(worldMaterial, true));
    arm.position.set(tx + 2.5, h, 0);
    mobile.add(arm);
    arms.push(arm);
  }

  // crawler-transporter (only visible during the rollout)
  const crawler = new THREE.Group();
  const c = new GeoBatch();
  c.add('crateGrey', xform(box(x1 - x0 - 2, 2.6, hz * 2 - 2), { x: (x0 + x1) / 2, y: -4.4 }));
  c.add('beamDark', xform(box(x1 - x0 - 1, 0.5, hz * 2 - 1), { x: (x0 + x1) / 2, y: -3.2 }));
  c.add('hazard', tileUV(xform(box(x1 - x0 - 1.9, 0.5, 0.08), { x: (x0 + x1) / 2, y: -4.9, z: hz - 0.96 }), 26, 0.6));
  c.add('hazard', tileUV(xform(box(x1 - x0 - 1.9, 0.5, 0.08), { x: (x0 + x1) / 2, y: -4.9, z: -hz + 0.96 }), 26, 0.6));
  for (const cx of [x0 + 4.5, x1 - 4.5]) {
    for (const cz of [-hz - 1.5, hz + 1.5]) {
      c.add('rubber', xform(box(7.5, 2.3, 2.6), { x: cx, y: G + 1.2, z: cz }));
      c.add('steel', xform(box(7.9, 0.4, 2.9), { x: cx, y: G + 2.45, z: cz }));
      for (const wx of [-2.9, 0, 2.9]) c.add('darkMetal', xform(cyl(0.95, 0.95, 2.8, 14), { rx: Math.PI / 2, x: cx + wx, y: G + 1.15, z: cz }));
      c.add('crateGrey', xform(box(2.2, 3.4, 2.2), { x: cx, y: -6.2 + 1.4, z: cz * 0.82 }));
    }
  }
  c.add('lampGlow', xform(box(0.2, 0.5, 3), { x: x1 - 0.9, y: -4.2, z: 0 }));
  c.add('craneYellow', xform(box(2.4, 2.2, 2.4), { x: x1 - 2.6, y: -4.4, z: hz - 2.3 }));
  crawler.add(c.build(worldMaterial, true));
  mobile.add(crawler);

  group.add(mobile);
  return { group, mobile, crawler, arms, towerHeight: towerH, towerX: tx };
}
