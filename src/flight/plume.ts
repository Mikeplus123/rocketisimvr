/**
 * Engine exhaust plumes (shader based) and the vapor cone.
 *
 * A plume is a soft additive shell hanging under a nozzle. Its look depends
 * on the fuel: kerosene burns orange-yellow and sooty, hydrogen is an almost
 * invisible blue with shock diamonds, solids are blinding white. As the air
 * pressure drops with altitude the exhaust is no longer squeezed and the
 * plume widens - exactly like on real launch footage.
 */
import * as THREE from 'three';
import { patchLogDepth } from '../core/logdepth';
import type { FuelType } from '../parts/types';

const VERT = /* glsl */ `
  uniform float uLen;
  uniform float uRadius;
  uniform float uExpand;
  uniform float uPower;
  uniform float uTime;
  uniform float uSeed;
  uniform vec3 uShape;
  varying float vT;
  varying float vAng;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    float t = -position.y;
    vT = t;
    vAng = atan(position.x, position.z);
    // sea level: a tight flame that narrows to a tip; vacuum: a wide fan
    float tight = (1.0 + 0.22 * sin(min(t * 6.0, 3.14159))) * (1.0 - 0.72 * pow(t, 1.3));
    float wide = 1.0 + 9.0 * pow(t, 0.62);
    float rad = uRadius * uShape.x * mix(tight, wide, uExpand);
    float wob = 1.0 + 0.05 * sin(t * 30.0 - uTime * 42.0 + uSeed * 7.0 + vAng * 3.0) * t * (1.0 - uExpand);
    vec3 p = vec3(position.x * rad * wob, -t * uLen * uShape.y * (0.55 + 0.45 * uPower), position.z * rad * wob);
    vec4 wp = modelMatrix * vec4(p, 1.0);
    // normal: outward, leaning back along the slope of the shell
    vec3 nl = normalize(vec3(position.x, 0.25 * (uExpand - 0.5), position.z));
    vN = normalize(mat3(modelMatrix) * nl);
    vV = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uCore;
  uniform vec3 uOuter;
  uniform vec3 uTail;
  uniform float uAlpha;
  uniform float uExpand;
  uniform float uPower;
  uniform float uTime;
  uniform float uSeed;
  uniform float uDiamonds;
  uniform float uLen;
  uniform float uRadius;
  uniform vec3 uShape;
  uniform float uSoft;
  varying float vT;
  varying float vAng;
  varying vec3 vN;
  varying vec3 vV;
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
    float facing = abs(dot(normalize(vN), normalize(vV)));
    // looking through the middle of the shell = dense and hot, the rim = thin
    float core = pow(facing, 2.6);
    float body = pow(facing, mix(0.9, 2.6, uSoft));
    float flick = n2(vec2(vAng * 2.2 + uSeed, vT * 9.0 - uTime * 26.0));
    float streak = n2(vec2(vAng * 7.0 + uSeed * 3.0, vT * 3.0 - uTime * 9.0));
    float fade = pow(1.0 - vT, mix(1.35, 2.4, uExpand)) * smoothstep(0.0, 0.03, vT + 0.01);
    float a = fade * body * (0.62 + 0.38 * flick) * (0.8 + 0.2 * streak);
    vec3 col = mix(uOuter, uCore, core * (1.0 - vT * 0.7));
    col = mix(col, uTail, smoothstep(0.35, 1.0, vT) * (1.0 - uExpand));
    // shock diamonds: bright knots where the flow re-compresses (only in thick air)
    float knots = pow(0.5 + 0.5 * cos(vT * uLen / (uRadius * 2.9) * 6.28318), 10.0) * exp(-vT * 5.0);
    col += uCore * knots * uDiamonds * (1.0 - uExpand) * core * 2.2;
    a *= uAlpha * uShape.z * mix(1.0, 0.16, uExpand) * (0.25 + 0.75 * uPower);
    gl_FragColor = vec4(col * a, a);
  }
`;

interface Look {
  core: number;
  outer: number;
  tail: number;
  alpha: number;
  intensity: number;
  /** Plume length in nozzle radii at sea level. */
  length: number;
  diamonds: number;
}

const LOOKS: Record<FuelType, Look> = {
  kerosene: { core: 0xfff0b8, outer: 0xff8a1e, tail: 0x8a2a06, alpha: 0.95, intensity: 3.4, length: 34, diamonds: 1.0 },
  hydrogen: { core: 0xcfe6ff, outer: 0x4f8cff, tail: 0x2a4fd0, alpha: 0.32, intensity: 2.2, length: 26, diamonds: 1.6 },
  solid: { core: 0xffffff, outer: 0xffd9a0, tail: 0xffa860, alpha: 1.0, intensity: 5.5, length: 40, diamonds: 0 },
  xenon: { core: 0xbff4ff, outer: 0x38c8ff, tail: 0x2090ff, alpha: 0.22, intensity: 1.6, length: 10, diamonds: 0 },
};

let plumeGeo: THREE.BufferGeometry | null = null;
function geometry(): THREE.BufferGeometry {
  if (!plumeGeo) {
    plumeGeo = new THREE.CylinderGeometry(1, 1, 1, 28, 24, true);
    plumeGeo.translate(0, -0.5, 0);
  }
  return plumeGeo;
}

export class Plume {
  readonly mesh: THREE.Mesh;
  readonly fuel: FuelType;
  private u: Record<string, THREE.IUniform>;
  private look: Look;
  /** Extra shells: white-hot core and soft outer glow. */
  private layers: THREE.Mesh[] = [];
  /** Smoothed 0..1 output. */
  power = 0;

  constructor(fuel: FuelType, nozzleRadius: number, seed: number) {
    this.fuel = fuel;
    const L = (this.look = LOOKS[fuel]);
    const c = (hex: number) => new THREE.Color(hex).multiplyScalar(L.intensity);
    this.u = {
      uCore: { value: c(L.core) },
      uOuter: { value: c(L.outer) },
      uTail: { value: new THREE.Color(L.tail).multiplyScalar(L.intensity * 0.6) },
      uAlpha: { value: L.alpha },
      uLen: { value: nozzleRadius * L.length },
      uRadius: { value: nozzleRadius },
      uExpand: { value: 0 },
      uPower: { value: 0 },
      uTime: { value: 0 },
      uSeed: { value: seed },
      uDiamonds: { value: L.diamonds },
      uShape: { value: new THREE.Vector3(1, 1, 1) },
      uSoft: { value: 0 },
    };
    const mat = patchLogDepth(new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }));
    this.mesh = new THREE.Mesh(geometry(), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 30;
    this.mesh.visible = false;
    // the same shader twice more: a narrow white-hot core and a wide soft glow
    const layer = (shape: [number, number, number], soft: number, hot: number): void => {
      const u = {
        ...this.u,
        uShape: { value: new THREE.Vector3(...shape) },
        uSoft: { value: soft },
        uOuter: { value: (this.u.uOuter.value as THREE.Color).clone().lerp(this.u.uCore.value as THREE.Color, hot) },
      };
      const m = new THREE.Mesh(geometry(), patchLogDepth(new THREE.ShaderMaterial({
        uniforms: u, vertexShader: VERT, fragmentShader: FRAG,
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      })));
      m.frustumCulled = false;
      m.renderOrder = 30;
      this.mesh.add(m);
      this.layers.push(m);
    };
    layer([0.42, 0.62, 1.2], 0, 0.8);
    layer([1.9, 1.12, 0.22], 1, 0);
  }

  /**
   * @param level engine output 0..1
   * @param pressureRatio outside air pressure / sea level pressure
   */
  update(dt: number, time: number, level: number, pressureRatio: number): void {
    this.power += (level - this.power) * Math.min(1, dt * (level > this.power ? 6 : 9));
    this.mesh.visible = this.power > 0.01;
    if (!this.mesh.visible) return;
    // the plume widens as the outside pressure falls (log scale: most of it happens high up)
    const expand = THREE.MathUtils.clamp(-Math.log10(Math.max(pressureRatio, 1e-5)) / 3.2, 0, 1);
    this.u.uExpand.value = expand;
    this.u.uPower.value = this.power;
    this.u.uTime.value = time;
    this.u.uLen.value = (this.u.uRadius.value as number) * this.look.length * (1 - 0.35 * expand);
  }

  dispose(): void {
    (this.mesh.material as THREE.Material).dispose();
    for (const m of this.layers) (m.material as THREE.Material).dispose();
    this.mesh.removeFromParent();
  }
}

// ------------------------------------------------------------- vapor cone
const CONE_VERT = /* glsl */ `
  varying float vT;
  varying vec3 vN;
  varying vec3 vV;
  varying float vAng;
  void main() {
    vT = uv.y;
    vAng = atan(position.x, position.z);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vN = normalize(mat3(modelMatrix) * normal);
    vV = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const CONE_FRAG = /* glsl */ `
  uniform float uAmount;
  uniform float uTime;
  varying float vT;
  varying vec3 vN;
  varying vec3 vV;
  varying float vAng;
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
    float facing = abs(dot(normalize(vN), normalize(vV)));
    // a disc of cloud: sharp leading edge, feathered trailing edge
    // vT = 1 at the front (narrow) end: sharp there, thinning out towards the back
    float band = (1.0 - smoothstep(0.86, 1.0, vT)) * smoothstep(0.0, 0.8, vT);
    float wisps = 0.55 + 0.45 * n2(vec2(vAng * 5.0, vT * 6.0 - uTime * 5.0));
    float a = band * wisps * (0.35 + 0.65 * pow(1.0 - facing, 1.4)) * uAmount;
    gl_FragColor = vec4(vec3(0.96, 0.97, 1.0) * 1.15, a * 0.85);
  }
`;

/** The cloud that flashes around a rocket near the speed of sound in humid air. */
export class VaporCone {
  readonly mesh: THREE.Mesh;
  private amount = 0;
  private u = { uAmount: { value: 0 }, uTime: { value: 0 } };

  constructor() {
    // unit shape: a flared skirt 1 long; scaled to the rocket in place()
    const geo = new THREE.CylinderGeometry(1, 2.9, 1, 40, 8, true);
    this.mesh = new THREE.Mesh(geo, patchLogDepth(new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: CONE_VERT,
      fragmentShader: CONE_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })));
    this.mesh.visible = false;
    this.mesh.renderOrder = 28;
    this.mesh.frustumCulled = false;
  }

  /** Fits the cone around the body: `radius` of the rocket, centred at height `y` (body frame). */
  place(radius: number, y: number, length: number): void {
    this.mesh.scale.set(radius * 1.25, length, radius * 1.25);
    this.mesh.position.set(0, y, 0);
  }

  update(dt: number, time: number, mach: number, altitude: number, q: number): void {
    // humid air only (low altitude), strongest right at Mach 1
    const near = Math.exp(-(((mach - 1.0) / 0.075) ** 2));
    const humid = 1 - THREE.MathUtils.smoothstep(altitude, 9000, 16000);
    const target = near * humid * THREE.MathUtils.smoothstep(q, 8000, 25000);
    this.amount += (target - this.amount) * Math.min(1, dt * 5);
    this.u.uAmount.value = this.amount;
    this.u.uTime.value = time;
    this.mesh.visible = this.amount > 0.02;
  }

  get strength(): number {
    return this.amount;
  }
}
