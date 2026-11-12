/**
 * Soft billboard particles for smoke, steam, sparks and explosions.
 * One instanced draw call per system; particles are simulated on the CPU.
 */
import * as THREE from 'three';
import { patchLogDepth } from '../core/logdepth';

const VERT = /* glsl */ `
  attribute vec3 iPos;
  attribute vec4 iColor;
  attribute vec2 iSize;
  varying vec2 vUv;
  varying vec4 vColor;
  varying float vSeed;
  void main() {
    vUv = uv;
    vColor = iColor;
    vSeed = iSize.y;
    vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
    float c = cos(iSize.y);
    float s = sin(iSize.y);
    vec2 q = position.xy * iSize.x;
    mv.xy += vec2(q.x * c - q.y * s, q.x * s + q.y * c);
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec4 vColor;
  varying float vSeed;
  float h2(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float n2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    vec2 c = vUv - 0.5;
    float d = length(c) * 2.0;
    if (d > 1.0) discard;
    // lumpy puff instead of a perfect disc
    float n = n2(c * 5.0 + vSeed * 3.7) * 0.6 + n2(c * 11.0 - vSeed) * 0.4;
    float a = smoothstep(1.0, 0.25, d + (n - 0.5) * 0.55) * vColor.a;
    // fake shading: brighter on top
    float shade = 0.82 + 0.3 * (c.y + 0.3) + (n - 0.5) * 0.25;
    gl_FragColor = vec4(vColor.rgb * shade, a);
  }
`;

export interface ParticleSpec {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  size0: number;
  size1: number;
  /** Start / end colour (linear rgb) and peak opacity. */
  r0: number;
  g0: number;
  b0: number;
  r1: number;
  g1: number;
  b1: number;
  alpha: number;
  /** Fraction of life spent fading in. */
  fadeIn?: number;
  /** Velocity lost per second (air drag). */
  drag?: number;
  /** Upward acceleration (hot gas rises), m/s^2. */
  rise?: number;
}

export class ParticleSystem {
  readonly mesh: THREE.Mesh;
  private n = 0;
  private readonly max: number;
  private p: Float64Array;
  private v: Float32Array;
  private meta: Float32Array; // age, life, size0, size1, alpha, fadeIn, drag, rise
  private col: Float32Array; // r0 g0 b0 r1 g1 b1
  private seed: Float32Array;
  private iPos: THREE.InstancedBufferAttribute;
  private iColor: THREE.InstancedBufferAttribute;
  private iSize: THREE.InstancedBufferAttribute;
  private geo: THREE.InstancedBufferGeometry;
  /** Overall brightness (sun / night). */
  light = 1;
  /** A light that tints nearby particles (the plume lighting its own smoke); range 0 = off. */
  readonly glowPos = new THREE.Vector3();
  glowRGB: [number, number, number] = [0, 0, 0];
  glowRange = 0;

  constructor(max: number, additive = false) {
    this.max = max;
    this.p = new Float64Array(max * 3);
    this.v = new Float32Array(max * 3);
    this.meta = new Float32Array(max * 8);
    this.col = new Float32Array(max * 6);
    this.seed = new Float32Array(max);
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.attributes.position);
    this.geo.setAttribute('uv', quad.attributes.uv);
    this.iPos = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.iColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.iSize = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2);
    for (const a of [this.iPos, this.iColor, this.iSize]) a.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('iPos', this.iPos);
    this.geo.setAttribute('iColor', this.iColor);
    this.geo.setAttribute('iSize', this.iSize);
    this.geo.instanceCount = 0;
    const mat = patchLogDepth(new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    }));
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 32 : 26;
  }

  get count(): number {
    return this.n;
  }

  emit(s: ParticleSpec): void {
    let i = this.n;
    if (i >= this.max) {
      // full: recycle the oldest relative to its life
      let worst = 0;
      let wv = -1;
      for (let k = 0; k < this.max; k += 7) {
        const f = this.meta[k * 8] / this.meta[k * 8 + 1];
        if (f > wv) {
          wv = f;
          worst = k;
        }
      }
      i = worst;
    } else this.n++;
    this.p[i * 3] = s.x;
    this.p[i * 3 + 1] = s.y;
    this.p[i * 3 + 2] = s.z;
    this.v[i * 3] = s.vx;
    this.v[i * 3 + 1] = s.vy;
    this.v[i * 3 + 2] = s.vz;
    const m = i * 8;
    this.meta[m] = 0;
    this.meta[m + 1] = s.life;
    this.meta[m + 2] = s.size0;
    this.meta[m + 3] = s.size1;
    this.meta[m + 4] = s.alpha;
    this.meta[m + 5] = s.fadeIn ?? 0.08;
    this.meta[m + 6] = s.drag ?? 0;
    this.meta[m + 7] = s.rise ?? 0;
    const c = i * 6;
    this.col[c] = s.r0;
    this.col[c + 1] = s.g0;
    this.col[c + 2] = s.b0;
    this.col[c + 3] = s.r1;
    this.col[c + 4] = s.g1;
    this.col[c + 5] = s.b1;
    this.seed[i] = Math.random() * 6.283;
  }

  /** @param floorY particles do not sink below this height (the ground), if given */
  update(dt: number, floorY: number | null = null): void {
    const pos = this.iPos.array as Float32Array;
    const colr = this.iColor.array as Float32Array;
    const size = this.iSize.array as Float32Array;
    const gr = this.glowRange;
    const gx = this.glowPos.x;
    const gy = this.glowPos.y;
    const gz = this.glowPos.z;
    let i = 0;
    while (i < this.n) {
      const m = i * 8;
      this.meta[m] += dt;
      if (this.meta[m] >= this.meta[m + 1]) {
        // remove: move the last particle into this slot
        const last = --this.n;
        if (last !== i) {
          this.p.copyWithin(i * 3, last * 3, last * 3 + 3);
          this.v.copyWithin(i * 3, last * 3, last * 3 + 3);
          this.meta.copyWithin(m, last * 8, last * 8 + 8);
          this.col.copyWithin(i * 6, last * 6, last * 6 + 6);
          this.seed[i] = this.seed[last];
        }
        continue;
      }
      const k = this.meta[m] / this.meta[m + 1];
      const drag = Math.exp(-this.meta[m + 6] * dt);
      this.v[i * 3] *= drag;
      this.v[i * 3 + 1] = this.v[i * 3 + 1] * drag + this.meta[m + 7] * dt;
      this.v[i * 3 + 2] *= drag;
      this.p[i * 3] += this.v[i * 3] * dt;
      this.p[i * 3 + 1] += this.v[i * 3 + 1] * dt;
      this.p[i * 3 + 2] += this.v[i * 3 + 2] * dt;
      if (floorY !== null && this.p[i * 3 + 1] < floorY) {
        // hit the ground: spread sideways instead
        this.p[i * 3 + 1] = floorY;
        const down = -this.v[i * 3 + 1];
        this.v[i * 3 + 1] = 0;
        const h = Math.hypot(this.v[i * 3], this.v[i * 3 + 2]) || 1;
        this.v[i * 3] += (this.v[i * 3] / h) * down * 0.6;
        this.v[i * 3 + 2] += (this.v[i * 3 + 2] / h) * down * 0.6;
      }
      pos[i * 3] = this.p[i * 3];
      pos[i * 3 + 1] = this.p[i * 3 + 1];
      pos[i * 3 + 2] = this.p[i * 3 + 2];
      const c = i * 6;
      const ck = Math.min(1, k * 2.2);
      colr[i * 4] = (this.col[c] + (this.col[c + 3] - this.col[c]) * ck) * this.light;
      colr[i * 4 + 1] = (this.col[c + 1] + (this.col[c + 4] - this.col[c + 1]) * ck) * this.light;
      colr[i * 4 + 2] = (this.col[c + 2] + (this.col[c + 5] - this.col[c + 2]) * ck) * this.light;
      if (gr > 0) {
        const d2 = (this.p[i * 3] - gx) ** 2 + (this.p[i * 3 + 1] - gy) ** 2 + (this.p[i * 3 + 2] - gz) ** 2;
        if (d2 < gr * gr) {
          const g = (1 - Math.sqrt(d2) / gr) ** 2;
          colr[i * 4] += this.glowRGB[0] * g;
          colr[i * 4 + 1] += this.glowRGB[1] * g;
          colr[i * 4 + 2] += this.glowRGB[2] * g;
        }
      }
      const fin = this.meta[m + 5];
      const fade = k < fin ? k / fin : 1 - ((k - fin) / (1 - fin)) ** 1.4;
      colr[i * 4 + 3] = this.meta[m + 4] * Math.max(0, fade);
      size[i * 2] = this.meta[m + 2] + (this.meta[m + 3] - this.meta[m + 2]) * (1 - (1 - k) ** 2);
      size[i * 2 + 1] = this.seed[i] + k * 0.6;
      i++;
    }
    this.geo.instanceCount = this.n;
    this.iPos.needsUpdate = true;
    this.iColor.needsUpdate = true;
    this.iSize.needsUpdate = true;
  }

  clear(): void {
    this.n = 0;
    this.geo.instanceCount = 0;
  }

  dispose(): void {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.removeFromParent();
  }
}
