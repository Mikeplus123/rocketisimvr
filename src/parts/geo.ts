/**
 * Geometry helpers for procedural modelling.
 *  - lathe(): revolve a 2D profile with crisp edges where the profile turns.
 *  - GeoBatch: collect many small geometries and merge them per material so
 *    a detailed part costs only a handful of draw calls.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface Xf {
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  s?: number | [number, number, number];
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

export function xform<T extends THREE.BufferGeometry>(g: T, t: Xf): T {
  _e.set(t.rx ?? 0, t.ry ?? 0, t.rz ?? 0, 'YXZ');
  _q.setFromEuler(_e);
  _p.set(t.x ?? 0, t.y ?? 0, t.z ?? 0);
  if (Array.isArray(t.s)) _s.set(t.s[0], t.s[1], t.s[2]);
  else _s.setScalar(t.s ?? 1);
  g.applyMatrix4(_m.compose(_p, _q, _s));
  return g;
}

export type Profile = Array<[number, number]>;

export interface LatheOptions {
  segments?: number;
  /** Metres per texture tile. 0 = UVs run 0..1 along the profile. */
  uvScale?: number;
  /** Corners sharper than this (radians) get a hard edge. */
  sharp?: number;
  /** Partial revolve (radians); default full circle. */
  arc?: number;
  arcStart?: number;
}

/**
 * Revolves [radius, y] points around the Y axis. Draw the profile from the
 * bottom up for an outward-facing surface (top down for an inner surface).
 */
export function lathe(profile: Profile, opts: LatheOptions = {}): THREE.BufferGeometry {
  const seg = opts.segments ?? 40;
  const sharp = opts.sharp ?? 0.5;
  const arc = opts.arc ?? Math.PI * 2;
  const a0 = opts.arcStart ?? 0;
  // drop duplicate points
  const pts: Profile = [];
  for (const p of profile) {
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-5) pts.push(p);
  }
  const n = pts.length;
  // segment normals in the profile plane (outward for a bottom-up profile)
  const segN: Array<[number, number]> = [];
  const dist: number[] = [0];
  let rMax = 0;
  for (let i = 0; i < n - 1; i++) {
    const dr = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dr, dy);
    segN.push([dy / len, -dr / len]);
    dist.push(dist[i] + len);
  }
  for (const p of pts) rMax = Math.max(rMax, p[0]);
  const total = dist[n - 1];
  const uRep = opts.uvScale ? Math.max(1, Math.round((arc * rMax) / opts.uvScale)) : 1;

  // Rings: each profile vertex becomes one ring (smooth) or two (hard edge).
  interface Ring { r: number; y: number; nr: number; ny: number; v: number }
  const rings: Ring[] = [];
  const ringOut: number[] = []; // ring index used as the start of segment i
  const ringIn: number[] = []; // ring index used as the end of segment i-1
  for (let i = 0; i < n; i++) {
    const prev = i > 0 ? segN[i - 1] : null;
    const next = i < n - 1 ? segN[i] : null;
    const v = opts.uvScale ? dist[i] / opts.uvScale : dist[i] / total;
    const push = (nn: [number, number]) => {
      rings.push({ r: pts[i][0], y: pts[i][1], nr: nn[0], ny: nn[1], v });
      return rings.length - 1;
    };
    if (prev && next) {
      const dot = prev[0] * next[0] + prev[1] * next[1];
      if (Math.acos(Math.min(1, Math.max(-1, dot))) > sharp) {
        ringIn[i] = push(prev);
        ringOut[i] = push(next);
      } else {
        const ar = prev[0] + next[0];
        const ay = prev[1] + next[1];
        const l = Math.hypot(ar, ay) || 1;
        ringIn[i] = ringOut[i] = push([ar / l, ay / l]);
      }
    } else {
      ringIn[i] = ringOut[i] = push((prev ?? next)!);
    }
  }

  const cols = seg + 1;
  const pos = new Float32Array(rings.length * cols * 3);
  const nor = new Float32Array(rings.length * cols * 3);
  const uv = new Float32Array(rings.length * cols * 2);
  for (let j = 0; j < rings.length; j++) {
    const rg = rings[j];
    for (let i = 0; i < cols; i++) {
      const th = a0 + (i / seg) * arc;
      const sn = Math.sin(th);
      const cs = Math.cos(th);
      const k = j * cols + i;
      pos[k * 3] = rg.r * sn;
      pos[k * 3 + 1] = rg.y;
      pos[k * 3 + 2] = rg.r * cs;
      nor[k * 3] = rg.nr * sn;
      nor[k * 3 + 1] = rg.ny;
      nor[k * 3 + 2] = rg.nr * cs;
      uv[k * 2] = (i / seg) * uRep;
      uv[k * 2 + 1] = rg.v;
    }
  }
  const idx: number[] = [];
  for (let s = 0; s < n - 1; s++) {
    const a = ringOut[s] * cols;
    const b = ringIn[s + 1] * cols;
    for (let i = 0; i < seg; i++) {
      idx.push(a + i, a + i + 1, b + i, a + i + 1, b + i + 1, b + i);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Ogive / power-series nose profile from base radius r at y0 up to a tip at y0 + h. */
export function ogiveProfile(r: number, y0: number, h: number, steps = 14, power = 0.62, tipR = 0): Profile {
  const out: Profile = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; // 0 at base, 1 at tip
    const rr = tipR + (r - tipR) * Math.pow(1 - t, power);
    out.push([i === steps ? tipR : rr, y0 + h * t]);
  }
  return out;
}

/** Bell nozzle profile from the throat (top, y1) down to the exit (y0). Returned bottom-up. */
export function bellProfile(rThroat: number, rExit: number, y0: number, y1: number, steps = 12, power = 0.55): Profile {
  const out: Profile = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; // 0 at exit, 1 at throat
    const rr = rThroat + (rExit - rThroat) * Math.pow(1 - t, power);
    out.push([rr, y0 + (y1 - y0) * t]);
  }
  return out;
}

export function cyl(rTop: number, rBot: number, h: number, seg = 24, open = false): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open);
}

/** Plain sharp box (thin plates, lattice members, anything too small to show a bevel). */
export function rawBox(w: number, h: number, d: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d);
}

/** Box with a small bevel on every edge (docs/STYLE.md: no plain boxes). UVs run 0..1 per face. */
export function bevelBox(w: number, h: number, d: number, bevel?: number): THREE.BufferGeometry {
  const m = Math.min(w, h, d);
  const r = bevel ?? Math.min(0.04, Math.max(0.008, m * 0.12));
  if (r <= 0 || (bevel === undefined && m < 0.15)) return new THREE.BoxGeometry(w, h, d);
  return new RoundedBoxGeometry(w, h, d, 1, r);
}

/** The standard box of every procedural model: bevelled when it is big enough to show. */
export function box(w: number, h: number, d: number): THREE.BufferGeometry {
  return bevelBox(w, h, d);
}

/** Horizontal ring (torus lying flat). */
export function ring(r: number, tube: number, seg = 40, tubeSeg = 8): THREE.BufferGeometry {
  return new THREE.TorusGeometry(r, tube, tubeSeg, seg).rotateX(Math.PI / 2);
}

/** Tube along a smooth curve through the given points. */
export function pipe(points: Array<[number, number, number]>, radius: number, seg = 24, radial = 8): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])), false, 'catmullrom', 0.3);
  return new THREE.TubeGeometry(curve, seg, radius, radial, false);
}

/** A patch of cylinder surface used for stencil decals. Text reads left-to-right from outside. */
export function decalPatch(radius: number, y: number, angle: number, heightM: number, aspect: number): THREE.BufferGeometry {
  const widthM = heightM * aspect;
  const theta = widthM / radius;
  const g = new THREE.CylinderGeometry(radius + 0.006, radius + 0.006, heightM, 10, 1, true, angle - theta / 2, theta);
  g.translate(0, y, 0);
  return g;
}

function normalize(g: THREE.BufferGeometry): THREE.BufferGeometry {
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
  }
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.index) {
    const n = g.attributes.position.count;
    const idx = new Array<number>(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    g.setIndex(idx);
  }
  g.morphAttributes = {};
  return g;
}

/** Collects geometry per material key and merges it into few meshes. */
export class GeoBatch {
  private buckets = new Map<string, THREE.BufferGeometry[]>();

  add(mat: string, g: THREE.BufferGeometry, t?: Xf): this {
    if (t) xform(g, t);
    let list = this.buckets.get(mat);
    if (!list) this.buckets.set(mat, (list = []));
    list.push(normalize(g));
    return this;
  }

  /** `count` copies of a geometry spaced evenly around the Y axis. */
  around(mat: string, count: number, make: (i: number) => THREE.BufferGeometry, angle0 = 0): this {
    for (let i = 0; i < count; i++) {
      const g = make(i);
      g.rotateY(angle0 + (i / count) * Math.PI * 2);
      this.add(mat, g);
    }
    return this;
  }

  /** Stencil text wrapped on a cylinder of the given radius. */
  decal(text: string, radius: number, y: number, angle: number, heightM: number, aspect: number, color = '#16181c', boxed = false): this {
    return this.add(`decal:${text}|${color}|${boxed ? 'box' : ''}`, decalPatch(radius, y, angle, heightM, aspect));
  }

  /** Merged geometry per material key (for callers that build their own meshes). */
  merged(): Map<string, THREE.BufferGeometry> {
    const out = new Map<string, THREE.BufferGeometry>();
    for (const [key, list] of this.buckets) {
      const g = list.length === 1 ? list[0] : mergeGeometries(list, false);
      if (g) out.set(key, g);
    }
    return out;
  }

  build(resolve: (key: string) => THREE.Material, shadows = true): THREE.Group {
    const group = new THREE.Group();
    for (const [key, g] of this.merged()) {
      const mesh = new THREE.Mesh(g, resolve(key));
      const decal = key.startsWith('decal:');
      mesh.castShadow = shadows && !decal;
      mesh.receiveShadow = shadows;
      mesh.userData.matKey = key;
      group.add(mesh);
    }
    return group;
  }
}
