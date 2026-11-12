/**
 * Sell effect: the part is wrapped in a blueprint-blue hologram wireframe,
 * shrinks a little, then dissolves upwards into particles (~0.6 s) with a
 * soft whoosh. Owns every GPU resource it creates and frees them at the end.
 */
import { patchLogDepth } from '../core/logdepth';
import * as THREE from 'three';
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import { ease, tween } from '../core/tween';
import { holoTime } from '../parts/hologram';
import type { PartView } from '../parts/partFactory';
import { disposePartView } from './partViews';

/** Wrap phase, then dissolve phase (seconds). Total ~0.6 s. */
const WRAP = 0.16;
const DISSOLVE = 0.44;
const PARTICLE_LIFE = 0.42;

const SHELL_VERT = /* glsl */ `
  uniform float uMinY;
  uniform float uMaxY;
  varying float vH;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vH = (position.y - uMinY) / max(0.001, uMaxY - uMinY);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    #ifdef HAS_NORMAL
      vNormal = normalize(mat3(modelMatrix) * normal);
    #else
      vNormal = vec3(0.0, 1.0, 0.0);
    #endif
    vView = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SHELL_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uWrap;
  uniform float uCut;
  uniform float uLine;
  varying float vH;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vView;
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  void main() {
    float n = hash(floor(vWorld * 9.0));
    float edge = vH + n * 0.12 - uCut * 1.15;
    if (edge < 0.0) discard;
    float glow = (1.0 - smoothstep(0.0, 0.07, edge)) * step(0.0001, uCut);
    float scan = 0.75 + 0.25 * sin(vWorld.y * 38.0 - uTime * 6.0);
    float a;
    if (uLine > 0.5) {
      a = 0.95 * uWrap * scan;
    } else {
      float fres = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.0);
      a = (0.1 + fres * 0.75) * scan * uWrap;
    }
    a += glow * 1.4;
    vec3 col = mix(uColor, vec3(1.0), clamp(glow * 0.75, 0.0, 1.0));
    gl_FragColor = vec4(col * 2.2 * a, a);
  }
`;

const PT_VERT = /* glsl */ `
  attribute vec3 aVel;
  attribute float aBirth;
  attribute float aSeed;
  uniform float uT;
  uniform float uScale;
  uniform float uLife;
  varying float vA;
  void main() {
    float age = uT - aBirth;
    float live = step(0.0, age);
    float t = max(age, 0.0);
    vA = live * clamp(1.0 - t / uLife, 0.0, 1.0);
    vec3 p = position + aVel * t + vec3(0.0, 2.6, 0.0) * t * t;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = uScale * (0.05 + 0.06 * aSeed) * (0.4 + 0.6 * vA) / max(0.1, -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;

const PT_FRAG = /* glsl */ `
  uniform vec3 uColor;
  varying float vA;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5 || vA <= 0.0) discard;
    float a = (1.0 - d * 2.0) * vA;
    gl_FragColor = vec4(mix(uColor, vec3(1.0), 0.35) * 2.4 * a, a);
  }
`;

/** Edge geometry is derived from shared part geometry, so it is cached and shared too. */
const edgeCache = new WeakMap<THREE.BufferGeometry, THREE.EdgesGeometry>();
function edgesOf(g: THREE.BufferGeometry): THREE.EdgesGeometry {
  let e = edgeCache.get(g);
  if (!e) edgeCache.set(g, (e = new THREE.EdgesGeometry(g, 28)));
  return e;
}

function shellMaterial(line: boolean, minY: number, maxY: number): THREE.ShaderMaterial {
  return patchLogDepth(new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(CONFIG.colors.holo) },
      uTime: holoTime,
      uWrap: { value: 0 },
      uCut: { value: 0 },
      uLine: { value: line ? 1 : 0 },
      uMinY: { value: minY },
      uMaxY: { value: maxY },
    },
    defines: line ? {} : { HAS_NORMAL: '' },
    vertexShader: SHELL_VERT,
    fragmentShader: SHELL_FRAG,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
}

/** Number of sell effects currently playing (debug overlay). */
export const sellFxStats = { active: 0 };

/**
 * Plays the effect on a part view that has already been taken out of the
 * registry, then disposes it. `delay` postpones the start (seconds).
 */
export function dissolvePart(scene: THREE.Scene, view: PartView, delay = 0): void {
  sellFxStats.active++;
  const group = view.group;
  group.userData.dissolving = true;
  const def = view.def;
  const minY = -def.height / 2;
  const maxY = def.height / 2;

  const surface = shellMaterial(false, minY, maxY);
  const lines = shellMaterial(true, minY, maxY);
  const originals: THREE.Mesh[] = [];
  const added: THREE.Object3D[] = [];
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m === view.pick || !m.visible || !m.parent?.visible) return;
    originals.push(m);
  });
  for (const m of originals) {
    const shell = new THREE.Mesh(m.geometry, surface);
    const edges = new THREE.LineSegments(edgesOf(m.geometry), lines);
    for (const o of [shell, edges]) {
      o.position.copy(m.position);
      o.quaternion.copy(m.quaternion);
      o.scale.copy(m.scale).multiplyScalar(1.004);
      o.renderOrder = 25;
      m.parent!.add(o);
      added.push(o);
    }
  }

  // particles: sampled from the part surface, born as the dissolve front passes
  const count = Math.round(THREE.MathUtils.clamp(80 + def.height * def.radius * 40, 120, 420));
  const pos = new Float32Array(count * 3);
  const vel = new Float32Array(count * 3);
  const birth = new Float32Array(count);
  const seed = new Float32Array(count);
  const sources = originals.map((m) => m.geometry.getAttribute('position')).filter(Boolean);
  const v = new THREE.Vector3();
  const centre = new THREE.Vector3();
  const points = new THREE.Points(new THREE.BufferGeometry(), patchLogDepth(new THREE.ShaderMaterial({
    uniforms: {
      uT: { value: -1 },
      uScale: { value: 420 },
      uLife: { value: PARTICLE_LIFE },
      uColor: { value: new THREE.Color(CONFIG.colors.holo) },
    },
    vertexShader: PT_VERT,
    fragmentShader: PT_FRAG,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })));
  points.frustumCulled = false;
  points.renderOrder = 26;
  const pointMat = points.material as THREE.ShaderMaterial;

  const sample = () => {
    // world positions at the shrunk pose the part has when the front passes
    group.updateMatrixWorld(true);
    group.getWorldPosition(centre);
    for (let i = 0; i < count; i++) {
      const src = sources[i % Math.max(1, sources.length)];
      if (src) v.fromBufferAttribute(src, Math.floor(Math.random() * src.count));
      else v.set((Math.random() - 0.5) * def.radius, (Math.random() - 0.5) * def.height, 0);
      const h = THREE.MathUtils.clamp((v.y - minY) / Math.max(0.001, maxY - minY), 0, 1);
      v.applyMatrix4(group.matrixWorld);
      pos.set([v.x, v.y, v.z], i * 3);
      const out = new THREE.Vector3(v.x - centre.x, 0, v.z - centre.z).normalize();
      vel.set([out.x * (0.3 + Math.random() * 0.5), 0.6 + Math.random() * 1.4, out.z * (0.3 + Math.random() * 0.5)], i * 3);
      birth[i] = (h / 1.15) * DISSOLVE + Math.random() * 0.04;
      seed[i] = Math.random();
    }
    const g = points.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aVel', new THREE.BufferAttribute(vel, 3));
    g.setAttribute('aBirth', new THREE.BufferAttribute(birth, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    scene.add(points);
  };

  const scale0 = group.scale.clone();
  const finish = () => {
    for (const o of added) o.removeFromParent();
    surface.dispose();
    lines.dispose();
    points.removeFromParent();
    points.geometry.dispose();
    pointMat.dispose();
    disposePartView(view);
    sellFxStats.active--;
  };

  // 1) wrap in the hologram
  tween(WRAP, (k) => {
    surface.uniforms.uWrap.value = k;
    lines.uniforms.uWrap.value = k;
    group.scale.copy(scale0).multiplyScalar(1 - 0.03 * k);
  }, {
    delay,
    ease: ease.outCubic,
    done: () => {
      originals.forEach((m) => (m.visible = false));
      audio.whoosh(Math.min(1, (def.height * 0.5 + def.radius) / 6));
      // 2) shrink and dissolve upwards into particles
      group.scale.copy(scale0).multiplyScalar(0.92);
      sample();
      tween(DISSOLVE + PARTICLE_LIFE, (k) => {
        const t = k * (DISSOLVE + PARTICLE_LIFE);
        const d = Math.min(1, t / DISSOLVE);
        group.scale.copy(scale0).multiplyScalar(0.97 - 0.12 * ease.outCubic(d));
        surface.uniforms.uCut.value = d;
        lines.uniforms.uCut.value = d;
        pointMat.uniforms.uT.value = t;
      }, { ease: ease.linear, done: finish });
    },
  });
}
