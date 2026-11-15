/**
 * The Mission Lab room: a compact, bright hangar. Static geometry only (merged by
 * material, shelves instanced). Budget: 3 fixed lights (hemi, one static-shadow key,
 * table glow), emissive panels do the mood.
 */
import * as THREE from 'three';
import { makeHoloMaterial } from '../parts/hologram';
import { mergeStatic } from '../world/merge';
import type { BoxCollider } from '../world/colliders';

export const ROOM = { x0: -7, x1: 7, z0: -5, z1: 6, h: 5 };
/** Build table: a fixed world object with real furniture size (1.2 m wide, top at 0.9 m). Never moved or scaled. */
export const TABLE = { x: 0, z: 0.4, r: 0.6, top: 0.9 };
/** Assembly hall behind the window (floor lower than the lab). */
export const HALL = { x0: -32, x1: 32, z0: -78, z1: -5.3, floor: -3, h: 95 };
export const MOUNT = { x: 0, z: -36, top: -3 + 3.2 };
/** The lab entrance: by the back shelves, facing the build table. */
export const LAB_SPAWN = { x: 0, z: 4.5, yaw: 0 };

/** A shelf place for one part: top of the board, facing `ry` (into the room). */
export interface Slot {
  x: number;
  y: number;
  z: number;
  ry: number;
}

export interface Anchor {
  x: number;
  y: number;
  z: number;
  ry: number;
}

export interface LabRoom {
  colliders: BoxCollider[];
  slots: Slot[];
  tableTop: THREE.Mesh;
  key: THREE.DirectionalLight;
  money: Anchor;
  checklist: Anchor;
  guide: Anchor;
  console: Anchor;
  refund: Anchor;
  missions: Anchor;
}

const std = (color: number, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const glow = (color: number, k: number) => new THREE.MeshStandardMaterial({ color: 0x111111, emissive: color, emissiveIntensity: k });

function add(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, ry = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.y = ry;
  m.castShadow = m.receiveShadow = true;
  g.add(m);
  return m;
}

const boxC = (x: number, z: number, w: number, d: number): BoxCollider => ({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });

export function buildRoom(scene: THREE.Scene): LabRoom {
  const colliders: BoxCollider[] = [];
  const g = new THREE.Group();
  const R = ROOM;
  const w = R.x1 - R.x0;
  const d = R.z1 - R.z0;
  const cz = (R.z0 + R.z1) / 2;

  // ---- lights (3, fixed)
  scene.add(new THREE.HemisphereLight(0xeef5ff, 0x8a8f96, 1.5));
  const key = new THREE.DirectionalLight(0xfff2e0, 2.0);
  key.position.set(26, 110, 18);
  key.target.position.set(0, 0, -30);
  key.castShadow = true;
  key.shadow.autoUpdate = false;
  key.shadow.mapSize.set(2048, 2048);
  const sc = key.shadow.camera;
  sc.left = -40; sc.right = 40; sc.top = 50; sc.bottom = -50; sc.near = 10; sc.far = 220;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.05;
  scene.add(key, key.target);
  const tableGlow = new THREE.PointLight(0x9fe4ff, 2.0, 5, 2);
  tableGlow.position.set(TABLE.x, 2.3, TABLE.z);
  scene.add(tableGlow);

  // ---- shell: light floor, white walls, navy trim, orange accent line
  const floor = std(0xb9c2cb, 0.8);
  const wall = std(0xf1f3f5, 0.9);
  const trim = std(0x24364a, 0.6, 0.2);
  const accent = std(0xff8a3d, 0.6);
  const panel = glow(0xf4f8ff, 2.6);
  add(g, new THREE.BoxGeometry(w, 0.2, d), floor, 0, -0.1, cz);
  add(g, new THREE.BoxGeometry(w, 0.2, d), wall, 0, R.h + 0.1, cz);
  add(g, new THREE.BoxGeometry(0.2, R.h, d), wall, R.x0 - 0.1, R.h / 2, cz);
  add(g, new THREE.BoxGeometry(0.2, R.h, d), wall, R.x1 + 0.1, R.h / 2, cz);
  add(g, new THREE.BoxGeometry(w, R.h, 0.2), wall, 0, R.h / 2, R.z1 + 0.1);
  // accent stripe round the three solid walls
  add(g, new THREE.BoxGeometry(0.03, 0.12, d), accent, R.x0 + 0.015, 2.75, cz);
  add(g, new THREE.BoxGeometry(0.03, 0.12, d), accent, R.x1 - 0.015, 2.75, cz);
  add(g, new THREE.BoxGeometry(w, 0.12, 0.03), accent, 0, 2.75, R.z1 - 0.015);
  // window wall: sill, tall glass, header that carries the money counter
  const winTop = 3.7;
  add(g, new THREE.BoxGeometry(w, 0.9, 0.3), trim, 0, 0.45, R.z0);
  add(g, new THREE.BoxGeometry(w, R.h - winTop, 0.3), trim, 0, (R.h + winTop) / 2, R.z0);
  for (let x = R.x0; x <= R.x1 + 0.01; x += w / 4) add(g, new THREE.BoxGeometry(0.12, winTop - 0.9, 0.3), trim, x, (winTop + 0.9) / 2, R.z0);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(w, winTop - 0.9), new THREE.MeshStandardMaterial({ color: 0x9fc6e0, transparent: true, opacity: 0.07, roughness: 0.05, depthWrite: false }));
  glass.position.set(0, (winTop + 0.9) / 2, R.z0);
  glass.renderOrder = 2;
  scene.add(glass);
  colliders.push({ minX: R.x0 - 1, maxX: R.x1 + 1, minZ: R.z0 - 1, maxZ: R.z0 + 0.15 });
  // ceiling light panels + beams
  for (const x of [-4.5, 0, 4.5]) for (const z of [-2.5, 1, 4.5]) add(g, new THREE.BoxGeometry(1.8, 0.04, 0.9), panel, x, R.h - 0.02, z);
  for (const z of [-0.75, 2.75]) add(g, new THREE.BoxGeometry(w, 0.25, 0.25), trim, 0, R.h - 0.125, z);
  // floor markings: ring round the table, walkway lines
  const mark = new THREE.MeshBasicMaterial({ color: 0x2a8fc0 });
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.25, 1.33, 48).rotateX(-Math.PI / 2), mark);
  ring.position.set(TABLE.x, 0.004, TABLE.z);
  g.add(ring);

  // ---- hologram build table
  const metal = std(0x33414f, 0.5, 0.5);
  add(g, new THREE.CylinderGeometry(TABLE.r * 0.55, TABLE.r * 0.8, TABLE.top - 0.06, 32), metal, TABLE.x, (TABLE.top - 0.06) / 2, TABLE.z);
  add(g, new THREE.CylinderGeometry(TABLE.r + 0.06, TABLE.r + 0.06, 0.06, 40), metal, TABLE.x, TABLE.top - 0.03, TABLE.z);
  add(g, new THREE.TorusGeometry(TABLE.r + 0.06, 0.012, 6, 40).rotateX(Math.PI / 2), glow(0x6fd8ff, 3), TABLE.x, TABLE.top - 0.03, TABLE.z);
  const tableTop = new THREE.Mesh(new THREE.CircleGeometry(TABLE.r, 48).rotateX(-Math.PI / 2), makeHoloMaterial({ color: 0x4fc3f7, opacity: 0.45 }));
  tableTop.position.set(TABLE.x, TABLE.top + 0.002, TABLE.z);
  scene.add(tableTop);

  // ---- shelves on three sides (one instanced mesh), two tiers
  const slots: Slot[] = [];
  const tiers = [0.72, 1.5];
  const boards: THREE.Matrix4[] = [];
  const m4 = (x: number, y: number, z: number, sx: number, sy: number, sz: number) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));
  const zs: number[] = [];
  for (let z = -2.3; z <= 4.6; z += 0.78) zs.push(z);
  const xs: number[] = [];
  for (let x = -5.46; x <= 5.5; x += 0.78) xs.push(x);
  for (const y of tiers) {
    for (const z of zs) slots.push({ x: R.x0 + 0.34, y, z, ry: Math.PI / 2 });
    for (const x of xs) slots.push({ x, y, z: R.z1 - 0.34, ry: Math.PI });
    for (const z of zs.slice().reverse()) slots.push({ x: R.x1 - 0.34, y, z, ry: -Math.PI / 2 });
    const zl = zs[zs.length - 1] - zs[0] + 0.78;
    const zc = (zs[0] + zs[zs.length - 1]) / 2;
    boards.push(m4(R.x0 + 0.3, y - 0.025, zc, 0.6, 0.05, zl), m4(R.x1 - 0.3, y - 0.025, zc, 0.6, 0.05, zl), m4(0, y - 0.025, R.z1 - 0.3, 11.8, 0.05, 0.6));
  }
  // uprights
  for (const z of [zs[0] - 0.39, 1.15, zs[zs.length - 1] + 0.39]) for (const x of [R.x0 + 0.3, R.x1 - 0.3]) boards.push(m4(x, 1.0, z, 0.56, 2.0, 0.05));
  for (const x of [-5.9, -1.95, 1.95, 5.9]) boards.push(m4(x, 1.0, R.z1 - 0.3, 0.05, 2.0, 0.56));
  const shelf = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), std(0x4a5a6b, 0.7, 0.2), boards.length);
  boards.forEach((b, i) => shelf.setMatrixAt(i, b));
  shelf.castShadow = shelf.receiveShadow = true;
  scene.add(shelf);
  colliders.push(boxC(R.x0 + 0.3, 1.15, 0.6, 7.9), boxC(R.x1 - 0.3, 1.15, 0.6, 7.9), boxC(0, R.z1 - 0.3, 11.9, 0.6));

  // ---- stations along the window wall
  const checklist: Anchor = { x: -5.2, y: 1.55, z: -3.7, ry: 0.55 };
  const refund: Anchor = { x: -2.7, y: 0, z: -3.3, ry: 0 };
  const consoleA: Anchor = { x: 2.7, y: 0, z: -3.5, ry: 0 };
  const guide: Anchor = { x: 5.1, y: 1.05, z: -3.6, ry: -0.55 };
  const missions: Anchor = { x: TABLE.x + 1.9, y: 0.95, z: TABLE.z + 1.1, ry: -0.9 };
  const money: Anchor = { x: 0, y: (R.h + winTop) / 2, z: R.z0 + 0.16, ry: 0 };
  const wood = std(0xc9a26b, 0.8);
  // checklist easel: two legs + cork board
  for (const s of [-0.62, 0.62]) add(g, new THREE.BoxGeometry(0.06, 2.3, 0.06), wood, checklist.x + Math.cos(checklist.ry) * s, 1.15, checklist.z - Math.sin(checklist.ry) * s);
  add(g, new THREE.BoxGeometry(1.5, 1.7, 0.04), std(0xb98a56, 0.95), checklist.x, checklist.y, checklist.z, checklist.ry);
  colliders.push(boxC(checklist.x, checklist.z, 1.3, 0.9));
  // guide stand: slanted reading desk
  add(g, new THREE.BoxGeometry(0.1, 1.0, 0.1), metal, guide.x, 0.5, guide.z);
  add(g, new THREE.BoxGeometry(1.5, 0.04, 0.7), wood, guide.x, guide.y - 0.02, guide.z, guide.ry);
  colliders.push(boxC(guide.x, guide.z, 1.2, 0.9));
  // mission card stand next to the table
  add(g, new THREE.BoxGeometry(0.08, missions.y, 0.08), metal, missions.x, missions.y / 2, missions.z);
  add(g, new THREE.BoxGeometry(1.0, 0.03, 0.5), wood, missions.x, missions.y, missions.z, missions.ry);
  colliders.push(boxC(missions.x, missions.z, 0.7, 0.7));
  // refund pad: round plate with hazard edge, lever post beside it
  add(g, new THREE.CylinderGeometry(0.75, 0.8, 0.08, 32), metal, refund.x, 0.04, refund.z);
  add(g, new THREE.TorusGeometry(0.75, 0.02, 6, 32).rotateX(Math.PI / 2), glow(0x58e08a, 2.5), refund.x, 0.085, refund.z);
  add(g, new THREE.BoxGeometry(0.16, 1.0, 0.16), metal, refund.x + 1.0, 0.5, refund.z);
  colliders.push(boxC(refund.x + 1.0, refund.z, 0.3, 0.3));

  // ---- assembly hall: bright, with the mount on a crawler
  const H = HALL;
  const concrete = std(0xa3aab1, 0.92);
  const hallWall = std(0x7f8a95, 0.85);
  const dark = std(0x3b4650, 0.8);
  const strip = glow(0xfff1d6, 3);
  const yellow = std(0xf2b705, 0.6);
  const hw = H.x1 - H.x0;
  const hd = H.z1 - H.z0;
  const hz = (H.z0 + H.z1) / 2;
  add(g, new THREE.BoxGeometry(hw, 0.4, hd), concrete, 0, H.floor - 0.2, hz);
  add(g, new THREE.BoxGeometry(0.6, H.h, hd), hallWall, H.x0 - 0.3, H.floor + H.h / 2, hz);
  add(g, new THREE.BoxGeometry(0.6, H.h, hd), hallWall, H.x1 + 0.3, H.floor + H.h / 2, hz);
  add(g, new THREE.BoxGeometry(hw, 0.6, hd), hallWall, 0, H.floor + H.h + 0.3, hz);
  add(g, new THREE.BoxGeometry(hw, -H.floor, 0.4), dark, 0, H.floor / 2, H.z1);
  // big hangar doors in the far wall: two leaves with a seam and hazard feet
  add(g, new THREE.BoxGeometry(hw, H.h, 0.6), hallWall, 0, H.floor + H.h / 2, H.z0 - 0.3);
  for (const s of [-1, 1]) {
    add(g, new THREE.BoxGeometry(14.6, 84, 0.3), std(0xd5dbe1, 0.7, 0.3), s * 7.4, H.floor + 42, H.z0 + 0.2);
    add(g, new THREE.BoxGeometry(14.6, 1.2, 0.34), yellow, s * 7.4, H.floor + 0.6, H.z0 + 0.2);
  }
  add(g, new THREE.BoxGeometry(31, 1.5, 0.4), dark, 0, H.floor + 84.8, H.z0 + 0.2);
  for (let z = H.z0 + 8; z < H.z1 - 4; z += 12) for (const sx of [H.x0 + 0.05, H.x1 - 0.05]) add(g, new THREE.BoxGeometry(0.08, H.h * 0.8, 0.5), strip, sx, H.floor + H.h * 0.45, z);
  // crawler transporter: deck on four track pods, mount pedestal with clamps
  add(g, new THREE.BoxGeometry(13, 1.2, 11), std(0x6d7780, 0.7, 0.3), MOUNT.x, H.floor + 1.9, MOUNT.z);
  for (const sx of [-5, 5]) for (const sz of [-4, 4]) add(g, new THREE.BoxGeometry(3.2, 1.3, 4.6), dark, MOUNT.x + sx, H.floor + 0.65, MOUNT.z + sz);
  add(g, new THREE.CylinderGeometry(4.0, 4.4, MOUNT.top - (H.floor + 2.5), 24), dark, MOUNT.x, (MOUNT.top + H.floor + 2.5) / 2, MOUNT.z);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    add(g, new THREE.BoxGeometry(0.6, 2.2, 0.6), yellow, MOUNT.x + Math.cos(a) * 3.6, MOUNT.top + 1.1, MOUNT.z + Math.sin(a) * 3.6);
  }
  // crawler way stripes towards the doors
  for (const sx of [-5, 5]) add(g, new THREE.BoxGeometry(0.5, 0.02, 34), yellow, sx, H.floor + 0.012, (MOUNT.z + H.z0) / 2 - 3);
  // service tower beside the mount
  for (const [x, z] of [[9, -40], [13, -40], [9, -44], [13, -44]]) add(g, new THREE.BoxGeometry(0.4, 80, 0.4), yellow, x, H.floor + 40, z);
  for (let y = 6; y < 80; y += 8) add(g, new THREE.BoxGeometry(4.6, 0.25, 4.6), dark, 11, H.floor + y, -42);

  mergeStatic(g);
  scene.add(g);
  return { colliders, slots, tableTop, key, money, checklist, guide, console: consoleA, refund, missions };
}
