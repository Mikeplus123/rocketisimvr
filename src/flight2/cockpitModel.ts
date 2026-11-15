/**
 * Crew capsule interior, built from the cockpit layout table (metres, eye at the origin, -Z ahead).
 * One palette of 6 materials, static geometry merged per material, no raw boxes.
 * Draw calls: 6 static + labels + 5 screens + lamps + rings + ~11 moving parts (< 40).
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LayoutItem } from '../core/layoutTable';
import { Button, ControlSet, Guard, Lever, Stick, Switch } from '../interact/controls';
import { BUTTON_TOP, COCKPIT_LAYOUT, cockpitHitZones, cockpitItem, SEAT_TRAVEL, STICK_GRIP_H, THROTTLE_TRAVEL, WARP_TRAVEL } from './cockpitLayout';
import { FONT } from './screens';
import { AXIS_Y, CUPOLA, cupolaFrame, wallPoints } from './hull';
import { AFT, HATCH } from '../zerog/cabinLayout';

// ---- palette (the only 6 materials of the capsule interior; tints come from vertex colours)
export const C = {
  white: 0xe9e6dc,
  pad: 0xd6d2c6,
  dark: 0x2b2f36,
  darker: 0x1d2026,
  steel: 0xb8bcc2,
  rubber: 0x141518,
  red: 0xc8281e,
  yellow: 0xe8b21c,
  warm: 0xffe7c4,
};

export interface Palette {
  panel: THREE.MeshStandardMaterial;
  console: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  rubber: THREE.MeshStandardMaterial;
  glow: THREE.MeshBasicMaterial;
  glass: THREE.MeshStandardMaterial;
}

export function makePalette(): Palette {
  return {
    panel: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 }),
    console: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.1 }),
    metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.55 }),
    rubber: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    glass: new THREE.MeshStandardMaterial({ color: 0xa8cfe6, transparent: true, opacity: 0.1, roughness: 0.04, metalness: 0, depthWrite: false }),
  };
}

const _c = new THREE.Color();

/** Geometry ready to merge: non-indexed, position / normal / uv / colour only, transformed. */
function prep(geo: THREE.BufferGeometry, m: THREE.Matrix4 | null, color: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
  const n = g.getAttribute('position').count;
  if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (m) g.applyMatrix4(m);
  _c.set(color);
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = _c.r;
    col[i * 3 + 1] = _c.g;
    col[i * 3 + 2] = _c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Collects geometry per material and merges it into one mesh each. */
export class Batch {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(mat: THREE.Material, geo: THREE.BufferGeometry, m: THREE.Matrix4 | null, color: number): void {
    let list = this.parts.get(mat);
    if (!list) this.parts.set(mat, (list = []));
    list.push(prep(geo, m, color));
  }
  build(parent: THREE.Object3D): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const [mat, list] of this.parts) {
      const mesh = new THREE.Mesh(mergeGeometries(list, false), mat);
      mesh.frustumCulled = false;
      parent.add(mesh);
      out.push(mesh);
    }
    this.parts.clear();
    return out;
  }
  /** One merged mesh of everything added for one material (moving parts). */
  static single(mat: THREE.Material, parts: Array<[THREE.BufferGeometry, THREE.Matrix4 | null, number]>): THREE.Mesh {
    return new THREE.Mesh(mergeGeometries(parts.map(([g, m, c]) => prep(g, m, c)), false), mat);
  }
}

const T = (x: number, y: number, z: number): THREE.Matrix4 => new THREE.Matrix4().makeTranslation(x, y, z);
const RX = (a: number): THREE.Matrix4 => new THREE.Matrix4().makeRotationX(a);
const RZ = (a: number): THREE.Matrix4 => new THREE.Matrix4().makeRotationZ(a);
const mul = (...m: THREE.Matrix4[]): THREE.Matrix4 => m.reduce((a, b) => a.clone().multiply(b));

/** Item frame: local +Z faces the eye. */
export function frameOf(it: LayoutItem): THREE.Matrix4 {
  return new THREE.Matrix4().compose(new THREE.Vector3(...it.pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(it.rot[0], it.rot[1], it.rot[2], 'XYZ')), new THREE.Vector3(1, 1, 1));
}

function place(obj: THREE.Object3D, m: THREE.Matrix4): void {
  m.decompose(obj.position, obj.quaternion, obj.scale);
}

function roundedRect(w: number, h: number, r: number, target: THREE.Shape | THREE.Path = new THREE.Shape()): THREE.Shape | THREE.Path {
  const x = -w / 2;
  const y = -h / 2;
  target.moveTo(x + r, y);
  target.lineTo(x + w - r, y);
  target.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  target.lineTo(x + w, y + h - r);
  target.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  target.lineTo(x + r, y + h);
  target.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
  target.lineTo(x, y + r);
  target.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return target;
}

/** Rounded bezel ring (recessed screen frame, window frame). */
function bezel(w: number, h: number, rim: number, depth: number, r: number, bevel = 0.003): THREE.BufferGeometry {
  const s = roundedRect(w + rim * 2, h + rim * 2, r + rim) as THREE.Shape;
  s.holes.push(roundedRect(w, h, r, new THREE.Path()) as THREE.Path);
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 6 });
}

/** Faces turned inward (we look at shells from the inside). */
function inside(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  const p = geo.getAttribute('position');
  const n = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < p.count; i += 3) {
    for (const a of [p, n, uv]) {
      if (!a) continue;
      for (let k = 0; k < a.itemSize; k++) {
        const t = a.array[(i + 1) * a.itemSize + k];
        a.array[(i + 1) * a.itemSize + k] = a.array[(i + 2) * a.itemSize + k];
        a.array[(i + 2) * a.itemSize + k] = t;
      }
    }
  }
  for (let i = 0; i < n.array.length; i++) n.array[i] = -n.array[i];
  return geo;
}

const rbox = (w: number, h: number, d: number, r = Math.min(w, h, d) * 0.22): THREE.BufferGeometry => new RoundedBoxGeometry(w, h, d, 2, r);

export const CONSOLE_R = 0.78;

export interface CockpitModel {
  group: THREE.Group;
  palette: Palette;
  controls: ControlSet;
  sw: Switch[];
  ignition: Button;
  stage: Button;
  guardIgnition: Guard;
  guardStage: Guard;
  throttle: Lever;
  warp: Lever;
  stick: Stick;
  seat: Lever;
  /** Arrow above each switch: shown (bobbing) over the next one to use. */
  arrows: THREE.Object3D[];
  /** Lamps: 0-2 switches, 3 seat release. */
  lamps: THREE.InstancedMesh;
  capIgnition: THREE.MeshBasicMaterial;
  capStage: THREE.MeshBasicMaterial;
  /** Screen meshes to give textures to. */
  monitor: THREE.Mesh;
  objectives: THREE.Mesh;
  screen: THREE.Mesh;
  strip: THREE.Mesh;
  hud: THREE.Mesh;
  /** Corridor rings ahead of the window. */
  rings: THREE.InstancedMesh;
  lights: { hemi: THREE.HemisphereLight; key: THREE.PointLight };
  /** Eye to glass distance and half height of the glass display (m). */
  hudDist: number;
  hudHalfH: number;
}

interface LabelSpec {
  text: string;
  m: THREE.Matrix4;
}

/** All labels in ONE canvas atlas and ONE mesh: crisp stencil-style caps. */
function buildLabels(specs: LabelSpec[]): THREE.Mesh {
  const CW = 256;
  const CH = 40;
  const cols = 4;
  const cv = document.createElement('canvas');
  cv.width = CW * cols;
  cv.height = CH * Math.ceil(specs.length / cols);
  const g = cv.getContext('2d')!;
  g.font = `bold 30px ${FONT}`;
  g.textBaseline = 'middle';
  g.fillStyle = '#ece9df';
  const pos: number[] = [];
  const uv: number[] = [];
  const H = 0.022;
  const v = new THREE.Vector3();
  specs.forEach((s, i) => {
    const cx = (i % cols) * CW;
    const cy = Math.floor(i / cols) * CH;
    const w = Math.min(CW - 8, g.measureText(s.text).width);
    g.fillText(s.text, cx + 4, cy + CH / 2 + 1, CW - 8);
    // stencil bridges: a thin gap through the middle of every letter
    g.globalCompositeOperation = 'destination-out';
    let x = cx + 4;
    for (const ch of s.text) {
      const cw = g.measureText(ch).width;
      if (ch !== ' ' && ch !== 'I') g.fillRect(x + cw / 2 - 1, cy + 4, 2, CH - 8);
      x += cw;
    }
    g.globalCompositeOperation = 'source-over';
    const hw = ((w + 8) / CH) * H * 0.5;
    const u0 = cx / cv.width;
    const u1 = (cx + w + 8) / cv.width;
    const v0 = 1 - (cy + CH) / cv.height;
    const v1 = 1 - cy / cv.height;
    const quad: Array<[number, number, number, number]> = [[-hw, -H / 2, u0, v0], [hw, -H / 2, u1, v0], [hw, H / 2, u1, v1], [-hw, -H / 2, u0, v0], [hw, H / 2, u1, v1], [-hw, H / 2, u0, v1]];
    for (const [qx, qy, qu, qv] of quad) {
      v.set(qx, qy, 0).applyMatrix4(s.m);
      pos.push(v.x, v.y, v.z);
      uv.push(qu, qv);
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return mesh;
}

function screenMesh(it: LayoutItem, lift = 0.001): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(it.size[0], it.size[1]), new THREE.MeshBasicMaterial({ color: 0x0a1820, toneMapped: false }));
  place(mesh, mul(frameOf(it), T(0, 0, lift)));
  return mesh;
}

export function buildCockpit(): CockpitModel {
  const group = new THREE.Group();
  group.name = 'capsule-interior';
  const P = makePalette();
  const b = new Batch();
  const labels: LabelSpec[] = [];
  const controls = new ControlSet();
  const L = cockpitItem;
  // hover highlight: a thin glowing ring round the control (shown by the ControlSet)
  const hoverMat = new THREE.MeshBasicMaterial({ color: 0x7fe6ff, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending });
  const ring = (r: number, parent: THREE.Object3D, at: THREE.Vector3, flat = false): THREE.Mesh => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.0018, 6, 32), hoverMat);
    m.position.copy(at);
    if (flat) m.rotation.x = Math.PI / 2;
    m.visible = false;
    m.renderOrder = 997;
    parent.add(m);
    return m;
  };
  const arrowGeo = new THREE.ConeGeometry(0.009, 0.02, 12).rotateX(Math.PI);
  const arrowMat = new THREE.MeshBasicMaterial({ color: 0xffb020, toneMapped: false });
  const arrows: THREE.Object3D[] = [];

  // ------------------------------------------------------------ shell: lathe wall, padded panel seams
  const pts = wallPoints();
  const toCabin = mul(T(0, AXIS_Y, 0), RX(-Math.PI / 2)); // lathe axis (+Y) -> the nose (-Z)
  // the wall is three lathes: the middle band leaves a gap for the cupola
  const { i0, i1, phi, half } = CUPOLA;
  b.add(P.panel, inside(new THREE.LatheGeometry(pts.slice(0, i0 + 1), 48)), toCabin, C.white);
  b.add(P.panel, inside(new THREE.LatheGeometry(pts.slice(i0, i1 + 1), 44, phi + half, Math.PI * 2 - half * 2)), toCabin, C.white);
  b.add(P.panel, inside(new THREE.LatheGeometry(pts.slice(i1), 48)), toCabin, C.white);
  // outer skin (seen on a spacewalk) and the aft deck with the hatch tunnel
  b.add(P.panel, new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(p.x + 0.05, p.y)), 48), toCabin, C.pad);
  const deck = new THREE.Shape();
  deck.absarc(0, 0, pts[0].x + 0.06, 0, Math.PI * 2, false);
  deck.holes.push(new THREE.Path().absarc(HATCH.x, HATCH.y - AXIS_Y, HATCH.r, 0, Math.PI * 2, true));
  b.add(P.console, new THREE.ShapeGeometry(deck, 32), T(0, AXIS_Y, AFT + 0.07), C.darker);
  b.add(P.metal, inside(new THREE.CylinderGeometry(HATCH.r, HATCH.r, 0.08, 28, 1, true)), mul(T(HATCH.x, HATCH.y, AFT + 0.035), RX(Math.PI / 2)), C.steel);
  // cupola: a recessed well in the wall with a round window (Earth below)
  const cup = cupolaFrame();
  const cz = cup.normal.clone();
  const cx = new THREE.Vector3(0, 0, 1);
  const cupM = new THREE.Matrix4().makeBasis(cx, new THREE.Vector3().crossVectors(cz, cx), cz).setPosition(cup.pos);
  const well = new THREE.Shape();
  roundedRect(cup.along + 0.12, cup.across + 0.12, 0.05, well);
  well.holes.push(new THREE.Path().absarc(0, 0, 0.21, 0, Math.PI * 2, true));
  b.add(P.panel, new THREE.ExtrudeGeometry(well, { depth: 0.02, bevelEnabled: false, curveSegments: 20 }), mul(cupM, T(0, 0, -0.14)), C.pad);
  for (const s of [-1, 1]) {
    b.add(P.panel, rbox(cup.along + 0.12, 0.03, 0.2, 0.01), mul(cupM, T(0, s * (cup.across / 2 + 0.03), -0.04)), C.pad);
    b.add(P.panel, rbox(0.03, cup.across + 0.12, 0.2, 0.01), mul(cupM, T(s * (cup.along / 2 + 0.03), 0, -0.04)), C.pad);
  }
  b.add(P.metal, new THREE.TorusGeometry(0.215, 0.016, 8, 32), mul(cupM, T(0, 0, -0.118)), C.steel);
  const cupGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.012, 32), P.glass);
  place(cupGlass, mul(cupM, T(0, 0, -0.128), RX(Math.PI / 2)));
  cupGlass.renderOrder = 999;
  group.add(cupGlass);
  // seams: rings at four stations + twelve along the wall
  for (const i of [2, 5, 8, 11]) {
    b.add(P.console, new THREE.TorusGeometry(pts[i].x - 0.006, 0.007, 6, 48), mul(toCabin, T(0, pts[i].y, 0), RX(Math.PI / 2)), C.dark);
  }
  const rib = pts.map((p) => new THREE.Vector2(p.x - 0.004, p.y));
  for (let k = 0; k < 12; k++) {
    b.add(P.console, inside(new THREE.LatheGeometry(rib, 1, (k / 12) * Math.PI * 2 + 0.13, 0.014)), toCabin, C.dark);
  }
  // aft bulkhead behind the seats
  const aft = new THREE.Shape();
  aft.absarc(0, 0, pts[0].x, 0, Math.PI * 2, false);
  // the plate is turned to face the cabin (x mirrored), so the hatch hole is drawn mirrored
  aft.holes.push(new THREE.Path().absarc(-HATCH.x, HATCH.y - AXIS_Y, HATCH.r, 0, Math.PI * 2, true));
  b.add(P.panel, new THREE.ShapeGeometry(aft, 32), mul(T(0, AXIS_Y, AFT), new THREE.Matrix4().makeRotationY(Math.PI)), C.pad);

  // ------------------------------------------------------------ window: bulkhead with the opening, bezel, thick glass
  const win = L('window');
  const wf = frameOf(win);
  const gw = win.size[0] - 0.04;
  const gh = win.size[1] - 0.04;
  const plate = new THREE.Shape();
  plate.absarc(0, 0, 1.0, 0, Math.PI * 2, false);
  plate.holes.push(roundedRect(gw, gh, 0.05, new THREE.Path()) as THREE.Path);
  b.add(P.panel, new THREE.ExtrudeGeometry(plate, { depth: 0.02, bevelEnabled: false, curveSegments: 24 }), mul(wf, T(0, 0, -0.045)), C.pad);
  b.add(P.metal, bezel(gw, gh, 0.03, 0.03, 0.05, 0.006), mul(wf, T(0, 0, -0.028)), C.steel);
  const glass = new THREE.Mesh(new THREE.ExtrudeGeometry(roundedRect(gw, gh, 0.05) as THREE.Shape, { depth: 0.012, bevelEnabled: false, curveSegments: 6 }), P.glass);
  place(glass, mul(wf, T(0, 0, -0.02)));
  glass.renderOrder = 999;
  group.add(glass);
  // glass display: in front of the glass, in the world (not head-locked)
  const hudW = gw - 0.02;
  const hudH = hudW / 2;
  const hud = new THREE.Mesh(new THREE.PlaneGeometry(hudW, hudH), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }));
  place(hud, mul(wf, T(0, 0, -0.004)));
  hud.renderOrder = 998;
  group.add(hud);

  // ------------------------------------------------------------ console: wrap-around shell centred on the eye
  const con = new THREE.SphereGeometry(CONSOLE_R, 40, 10, Math.PI * 1.5 - 0.92, 1.84, THREE.MathUtils.degToRad(83), THREE.MathUtils.degToRad(36));
  b.add(P.console, inside(con), null, C.darker);
  // side consoles under the hands, seat-release bracket
  b.add(P.console, rbox(0.3, 0.1, 0.36, 0.03), T(-0.25, -0.46, -0.37), C.dark);
  b.add(P.console, rbox(0.2, 0.1, 0.28, 0.03), T(0.3, -0.49, -0.32), C.dark);

  // recessed housings for everything on the console
  const housing = (it: LayoutItem, rim: number, color = C.dark): void => {
    const f = frameOf(it);
    const dist = Math.hypot(it.pos[0], it.pos[1], it.pos[2]);
    const depth = Math.max(0.02, CONSOLE_R - dist + 0.02);
    b.add(P.console, rbox(it.size[0] + rim * 2, it.size[1] + rim * 2, depth, 0.008), mul(f, T(0, 0, -depth / 2 - 0.001)), color);
  };
  const recessed = (it: LayoutItem): THREE.Mesh => {
    housing(it, 0.012);
    b.add(P.console, bezel(it.size[0], it.size[1], 0.01, 0.01, 0.006), mul(frameOf(it), T(0, 0, 0)), C.dark);
    return screenMesh(it);
  };
  const monitor = recessed(L('monitor'));
  const objectives = recessed(L('objectives'));
  const screen = recessed(L('screen'));
  const strip = recessed(L('strip'));
  group.add(monitor, objectives, screen, strip);

  // ------------------------------------------------------------ switches: guard ring, nut, metal bat
  const lamps = new THREE.InstancedMesh(rbox(0.016, 0.007, 0.004, 0.0015), new THREE.MeshBasicMaterial({ toneMapped: false }), 4);
  lamps.frustumCulled = false;
  const sw: Switch[] = [];
  (['sw_power', 'sw_fuel', 'sw_arm'] as const).forEach((id, i) => {
    const it = L(id);
    const f = frameOf(it);
    housing(it, 0.004);
    b.add(P.metal, new THREE.TorusGeometry(0.012, 0.0028, 8, 20), mul(f, T(0, 0, 0.001)), C.steel);
    b.add(P.metal, new THREE.CylinderGeometry(0.007, 0.008, 0.008, 6), mul(f, T(0, 0, 0.004), RX(Math.PI / 2)), C.steel);
    const s = controls.add(new Switch(id, it.label!));
    place(s.root, f);
    const pivot = new THREE.Group();
    pivot.position.z = 0.004;
    pivot.add(Batch.single(P.metal, [[new THREE.CapsuleGeometry(0.0038, 0.022, 3, 8), mul(T(0, 0, 0.014), RX(Math.PI / 2)), C.steel]]));
    pivot.rotation.x = 0.45;
    s.root.add(pivot);
    s.moving = pivot;
    s.hoverMesh = ring(0.02, s.root, new THREE.Vector3(0, 0, 0.006));
    const arrow = new THREE.Mesh(arrowGeo, arrowMat);
    arrow.position.set(0, 0.062, 0.012);
    arrow.visible = false;
    s.root.add(arrow);
    arrows.push(arrow);
    group.add(s.root);
    sw.push(s);
    lamps.setMatrixAt(i, mul(f, T(0, 0.029, 0.002)));
  });

  // ------------------------------------------------------------ guarded buttons
  const makeButton = (id: 'ignition' | 'stage', color: number): { btn: Button; guard: Guard; cap: THREE.MeshBasicMaterial } => {
    const it = L(id);
    const f = frameOf(it);
    housing(it, 0.008);
    b.add(P.console, bezel(0.033, 0.033, 0.005, 0.006, 0.004, 0.0015), f, C.darker);
    const btn = controls.add(new Button(id, it.label!, 0.015, BUTTON_TOP));
    place(btn.root, f);
    const cap = new THREE.MeshBasicMaterial({ color, toneMapped: false });
    const capMesh = new THREE.Mesh(rbox(0.03, 0.03, 0.012, 0.003), cap);
    capMesh.position.z = 0.006;
    const mover = new THREE.Group();
    mover.add(capMesh);
    btn.root.add(mover);
    btn.moving = mover;
    group.add(btn.root);
    // red striped guard, hinged above the button
    const guard = controls.add(new Guard(`guard_${id}`, `${it.label} GUARD`, 0.05));
    place(guard.root, mul(f, T(0, 0.032, 0.002)));
    const slabs: Array<[THREE.BufferGeometry, THREE.Matrix4 | null, number]> = [];
    for (let k = 0; k < 5; k++) slabs.push([rbox(0.0112, 0.058, 0.004, 0.0015), T((k - 2) * 0.0112, 0.029, -0.022), k % 2 ? C.white : C.red]);
    for (const sx of [-1, 1]) slabs.push([rbox(0.003, 0.058, 0.02, 0.001), T(sx * 0.0295, 0.029, -0.012), C.red]);
    slabs.push([new THREE.CylinderGeometry(0.004, 0.004, 0.064, 8), RZ(Math.PI / 2), C.steel]);
    const cover = new THREE.Group();
    cover.add(Batch.single(P.panel, slabs));
    guard.root.add(cover);
    guard.moving = cover;
    guard.refresh();
    group.add(guard.root);
    // guard + button: one target (lift, then press)
    guard.setCover(btn);
    guard.hoverMesh = ring(0.03, btn.root, new THREE.Vector3(0, 0, 0.004));
    btn.enabled = false;
    return { btn, guard, cap };
  };
  const ig = makeButton('ignition', 0xffa52a);
  const st = makeButton('stage', 0xe9eef2);

  // ------------------------------------------------------------ throttle: T-handle in a slotted track
  const track = (it: LayoutItem, travel: number): THREE.Matrix4 => {
    const f = frameOf(it);
    housing(it, 0.006);
    for (const sx of [-1, 1]) b.add(P.metal, rbox(0.004, travel * 2 + 0.03, 0.006, 0.0015), mul(f, T(sx * 0.008, 0, 0.003)), C.steel);
    b.add(P.rubber, rbox(0.012, travel * 2 + 0.024, 0.002, 0.0008), mul(f, T(0, 0, 0.0012)), C.rubber);
    return f;
  };
  const thrIt = L('throttle');
  // full travel with ~12 cm of hand movement, small deadzone; it stays where it is let go
  const throttle = controls.add(new Lever('throttle', thrIt.label!, { mode: 'slide', a: -THROTTLE_TRAVEL, b: THROTTLE_TRAVEL, span: 0.12, deadzone: 0.004 }));
  place(throttle.root, track(thrIt, THROTTLE_TRAVEL));
  const tHandle = new THREE.Group();
  tHandle.add(Batch.single(P.rubber, [
    [new THREE.CylinderGeometry(0.004, 0.004, 0.034, 8), mul(T(0, 0, 0.017), RX(Math.PI / 2)), C.steel],
    [new THREE.CapsuleGeometry(0.009, 0.036, 4, 10), mul(T(0, 0, 0.036), RZ(Math.PI / 2)), C.rubber],
  ]));
  throttle.root.add(tHandle);
  throttle.moving = tHandle;
  throttle.hoverMesh = ring(0.026, tHandle, new THREE.Vector3(0, 0, 0.036));
  throttle.refresh();
  group.add(throttle.root);

  const warpIt = L('warp');
  const warp = controls.add(new Lever('warp', warpIt.label!, { mode: 'slide', a: -WARP_TRAVEL, b: WARP_TRAVEL, detents: [0, 0.25, 0.5, 0.75, 1], span: 0.1, deadzone: 0.004 }));
  place(warp.root, track(warpIt, WARP_TRAVEL));
  const wHandle = new THREE.Group();
  wHandle.add(Batch.single(P.rubber, [
    [new THREE.CylinderGeometry(0.003, 0.003, 0.028, 8), mul(T(0, 0, 0.014), RX(Math.PI / 2)), C.steel],
    [new THREE.SphereGeometry(0.011, 12, 8), T(0, 0, 0.032), C.yellow],
  ]));
  warp.root.add(wHandle);
  warp.moving = wHandle;
  warp.hoverMesh = ring(0.02, wHandle, new THREE.Vector3(0, 0, 0.032));
  warp.refresh();
  group.add(warp.root);

  // ------------------------------------------------------------ stick: rubber boot, shaft, contoured grip
  const stIt = L('stick');
  const baseY = -stIt.size[1] / 2;
  const stick = controls.add(new Stick('stick', 'STICK', STICK_GRIP_H));
  stick.root.position.set(stIt.pos[0], stIt.pos[1] + baseY, stIt.pos[2]);
  const boot = [[0.034, 0], [0.03, 0.006], [0.033, 0.012], [0.024, 0.018], [0.027, 0.024], [0.017, 0.03], [0.019, 0.036], [0.009, 0.044]].map(([r, y]) => new THREE.Vector2(r, y));
  b.add(P.rubber, new THREE.LatheGeometry(boot, 20), T(stIt.pos[0], stIt.pos[1] + baseY, stIt.pos[2]), C.rubber);
  const grip = [[0.0001, 0.07], [0.013, 0.072], [0.016, 0.09], [0.0145, 0.11], [0.0175, 0.13], [0.0165, 0.148], [0.011, 0.158], [0.0001, 0.16]].map(([r, y]) => new THREE.Vector2(r, y));
  const sPivot = new THREE.Group();
  sPivot.add(Batch.single(P.rubber, [
    [new THREE.CylinderGeometry(0.006, 0.006, 0.05, 8), T(0, 0.05, 0), C.steel],
    [new THREE.LatheGeometry(grip, 16), null, C.darker],
    [rbox(0.008, 0.012, 0.01, 0.002), T(0, 0.14, -0.017), C.red],
  ]));
  stick.root.add(sPivot);
  stick.moving = sPivot;
  stick.hoverMesh = ring(0.028, sPivot, new THREE.Vector3(0, STICK_GRIP_H, 0), true);
  group.add(stick.root);

  // ------------------------------------------------------------ seat release: striped pull handle
  const seatIt = L('seat');
  const sf = frameOf(seatIt);
  housing(seatIt, 0.006);
  const seat = controls.add(new Lever('seat', seatIt.label!, { mode: 'slide', a: 0, b: -SEAT_TRAVEL, springTo: 0, span: 0.05, deadzone: 0.003 }));
  place(seat.root, sf);
  const bar: Array<[THREE.BufferGeometry, THREE.Matrix4 | null, number]> = [];
  for (let k = 0; k < 6; k++) bar.push([new THREE.CylinderGeometry(0.0075, 0.0075, 0.0152, 10), mul(T((k - 2.5) * 0.015, 0, 0.03), RZ(Math.PI / 2)), k % 2 ? C.rubber : C.yellow]);
  for (const sx of [-1, 1]) bar.push([new THREE.CylinderGeometry(0.004, 0.004, 0.03, 8), mul(T(sx * 0.045, 0, 0.015), RX(Math.PI / 2)), C.steel]);
  const pull = new THREE.Group();
  pull.add(Batch.single(P.rubber, bar));
  seat.root.add(pull);
  seat.moving = pull;
  seat.hoverMesh = ring(0.05, pull, new THREE.Vector3(0, 0, 0.03));
  seat.refresh();
  group.add(seat.root);
  // hit zones: big, but only into free space (never overlapping)
  controls.setZones(cockpitHitZones());
  lamps.setMatrixAt(3, mul(sf, T(0, 0.028, 0.002), new THREE.Matrix4().makeScale(4, 1, 1)));
  for (let i = 0; i < 4; i++) lamps.setColorAt(i, _c.set(0x20262c));
  lamps.instanceMatrix.needsUpdate = true;
  group.add(lamps);

  // ------------------------------------------------------------ two contoured seats (extruded profile, headrest, straps)
  const prof = new THREE.Shape();
  prof.moveTo(-0.44, 0.02);
  prof.splineThru([[-0.2, -0.01], [0, -0.02], [0.06, 0.06], [0.09, 0.3], [0.11, 0.6], [0.1, 0.72], [0.12, 0.88]].map(([x, y]) => new THREE.Vector2(x, y)));
  prof.lineTo(0.2, 0.88);
  prof.splineThru([[0.19, 0.6], [0.17, 0.3], [0.13, -0.02], [0.02, -0.1], [-0.44, -0.06]].map(([x, y]) => new THREE.Vector2(x, y)));
  prof.closePath();
  const seatGeo = (): THREE.BufferGeometry => new THREE.ExtrudeGeometry(prof, { depth: 0.46, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 2, curveSegments: 8 });
  // profile X -> cabin +Z (back), extrusion -> cabin -X
  const seatM = (x: number): THREE.Matrix4 => mul(T(x + 0.23, -0.78, 0.05), new THREE.Matrix4().makeRotationY(-Math.PI / 2));
  for (const x of [0, 0.82]) {
    b.add(P.panel, seatGeo(), seatM(x), C.pad);
    // headrest wings
    for (const sx of [-1, 1]) b.add(P.panel, rbox(0.05, 0.16, 0.1, 0.02), T(x + sx * 0.17, 0.0, 0.13), C.white);
    // lap + shoulder straps with buckle
    for (const sx of [-1, 1]) b.add(P.rubber, rbox(0.04, 0.5, 0.006, 0.002), mul(T(x + sx * 0.1, -0.42, 0.13), RX(-0.14)), C.rubber);
    b.add(P.metal, rbox(0.07, 0.05, 0.012, 0.004), T(x, -0.7, -0.05), C.steel);
  }

  // ------------------------------------------------------------ emissive strips (the soft interior light)
  for (const sx of [-1, 1]) {
    b.add(P.glow, rbox(0.012, gh + 0.06, 0.006, 0.002), mul(wf, T(sx * (gw / 2 + 0.05), 0, -0.02)), C.warm);
    b.add(P.glow, rbox(0.01, 0.01, 0.5, 0.003), T(sx * 0.62, -0.62, -0.2), C.warm);
  }

  // ------------------------------------------------------------ labels
  for (const it of COCKPIT_LAYOUT) {
    if (it.label === undefined) continue;
    const f = frameOf(it);
    const above = it.kind === 'screen';
    const y = it.kind === 'label' ? 0 : above ? it.size[1] / 2 + 0.024 : -it.size[1] / 2 - 0.016;
    labels.push({ text: it.label, m: mul(f, T(0, y, above ? 0.012 : 0.002)) });
  }
  // label plate for the stick
  const sl = L('stick_label');
  b.add(P.console, rbox(sl.size[0] + 0.01, sl.size[1] + 0.008, 0.004, 0.0015), mul(frameOf(sl), T(0, 0, -0.003)), C.darker);

  b.build(group);
  group.add(buildLabels(labels));

  // ------------------------------------------------------------ corridor rings outside (gold when on track)
  const rings = new THREE.InstancedMesh(new THREE.TorusGeometry(1, 0.035, 6, 36), new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, opacity: 0.85, depthWrite: false }), 6);
  rings.frustumCulled = false;
  rings.visible = false;

  // ------------------------------------------------------------ lights: hemisphere + one warm key
  const hemi = new THREE.HemisphereLight(0xe6eeff, 0x3d3830, 1.5);
  const key = new THREE.PointLight(0xffe0b4, 1.6, 5, 1);
  key.position.set(0.25, 0.55, 0.25);
  group.add(hemi, key);

  const eyeToGlass = Math.hypot(win.pos[0], win.pos[1], win.pos[2]);
  return {
    group, palette: P, controls, sw, arrows, ignition: ig.btn, stage: st.btn, guardIgnition: ig.guard, guardStage: st.guard,
    throttle, warp, stick, seat, lamps, capIgnition: ig.cap, capStage: st.cap, monitor, objectives, screen, strip, hud, rings,
    lights: { hemi, key }, hudDist: eyeToGlass, hudHalfH: hudH / 2,
  };
}
