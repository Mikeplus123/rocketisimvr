/**
 * Vertex-coloured geometry batch: a whole interior / cockpit / figure becomes ONE
 * draw call per material kind (lit, glowing). Cheap enough for a Quest.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const _m = new THREE.Matrix4();
const _e = new THREE.Euler();
const _c = new THREE.Color();

let litMat: THREE.MeshStandardMaterial | null = null;
let glowMat: THREE.MeshBasicMaterial | null = null;

/** Shared lit material (vertex colours, soft satin). */
export function litMaterial(): THREE.MeshStandardMaterial {
  return (litMat ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.05, side: THREE.DoubleSide }));
}

/** Shared self-lit material (LED strips, screens, lamps). */
export function glowMaterial(): THREE.MeshBasicMaterial {
  return (glowMat ??= new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
}

export class VBatch {
  private geos: THREE.BufferGeometry[] = [];
  private stack: THREE.Matrix4[] = [new THREE.Matrix4()];

  /** Everything added until pop() is placed relative to this frame. */
  push(x: number, y: number, z: number, ry = 0, rx = 0): this {
    const m = new THREE.Matrix4().makeRotationFromEuler(_e.set(rx, ry, 0, 'YXZ')).setPosition(x, y, z);
    this.stack.push(new THREE.Matrix4().multiplyMatrices(this.stack[this.stack.length - 1], m));
    return this;
  }

  pop(): this {
    this.stack.pop();
    return this;
  }

  add(g: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    if (!g.index) g = g.toNonIndexed();
    else g = g.toNonIndexed();
    g.deleteAttribute('uv');
    const n = g.getAttribute('position').count;
    const arr = new Float32Array(n * 3);
    _c.set(color);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = _c.r;
      arr[i * 3 + 1] = _c.g;
      arr[i * 3 + 2] = _c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    _m.makeRotationFromEuler(_e.set(rx, ry, rz, 'XYZ')).setPosition(x, y, z);
    g.applyMatrix4(_m.premultiply(this.stack[this.stack.length - 1]));
    this.geos.push(g);
    return this;
  }

  /** Applies a matrix to the geometry added last (console panels on an arc). */
  applyLast(m: THREE.Matrix4): this {
    this.geos[this.geos.length - 1].applyMatrix4(m);
    return this;
  }

  box(w: number, h: number, d: number, color: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    return this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz);
  }

  /** Cylinder along Y (rotate with rx / rz). */
  cyl(r: number, h: number, color: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, seg = 14, r2 = r): this {
    return this.add(new THREE.CylinderGeometry(r2, r, h, seg), color, x, y, z, rx, ry, rz);
  }

  /** Padded pill (capsule) along Y. */
  pill(r: number, len: number, color: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    return this.add(new THREE.CapsuleGeometry(r, len, 3, 10), color, x, y, z, rx, ry, rz);
  }

  sph(r: number, color: number, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1): this {
    return this.add(new THREE.SphereGeometry(r, 14, 10).scale(sx, sy, sz), color, x, y, z);
  }

  get empty(): boolean {
    return this.geos.length === 0;
  }

  mesh(mat: THREE.Material): THREE.Mesh {
    const g = mergeGeometries(this.geos, false) ?? new THREE.BufferGeometry();
    this.geos.forEach((q) => q.dispose());
    this.geos = [];
    return new THREE.Mesh(g, mat);
  }
}
