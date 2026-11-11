/**
 * Everything outside the hangar doors: sky dome, sun, apron, the distant
 * launch pad and the horizon. Purely visual.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { GeoBatch, box, cyl, xform } from '../parts/geo';
import { tileUV, worldMaterial } from './worldMaterials';

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 p = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
    gl_Position = p.xyww;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uSunDir;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, 0.0, 1.0);
    vec3 col = mix(uHorizon, uZenith, pow(h, 0.45));
    // soft clouds band: cheap layered sines
    float c = sin(d.x * 9.0 + d.z * 4.0) * sin(d.z * 7.0 - d.x * 3.0) * 0.5 + 0.5;
    c = smoothstep(0.62, 0.95, c) * smoothstep(0.02, 0.2, h) * (1.0 - smoothstep(0.3, 0.6, h));
    col = mix(col, vec3(1.0), c * 0.35);
    float sun = max(dot(d, normalize(uSunDir)), 0.0);
    col += vec3(1.0, 0.93, 0.8) * (pow(sun, 900.0) * 6.0 + pow(sun, 12.0) * 0.22);
    // below the horizon fade to ground haze
    col = mix(col, uHorizon * 0.92, smoothstep(0.0, -0.08, d.y));
    gl_FragColor = vec4(col, 1.0);
  }
`;

export const SUN_DIR = new THREE.Vector3(0.28, 0.5, 0.82).normalize();
export const HORIZON_COLOR = new THREE.Color(0xd9e6f0);

export function buildEnvironment(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'environment';
  const L = CONFIG.world.hangar.halfLength;

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 16),
    new THREE.ShaderMaterial({
      uniforms: {
        uZenith: { value: new THREE.Color(0x4f8fd0) },
        uHorizon: { value: HORIZON_COLOR },
        uSunDir: { value: SUN_DIR },
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  group.add(sky);

  const b = new GeoBatch();
  const flat = (w: number, d: number, x: number, y: number, z: number) =>
    xform(new THREE.PlaneGeometry(w, d), { rx: -Math.PI / 2, x, y, z });
  // ground: sand, apron, crawlerway to the pad, distant water
  b.add('sand', flat(6000, 6000, 0, -0.06, 1500));
  b.add('apron', tileUV(flat(160, 120, 0, -0.02, L + 59), 160 / 6, 120 / 6));
  b.add('padConcrete', flat(26, 760, 0, -0.03, L + 500));
  b.add('grass', flat(900, 700, -480, -0.04, L + 480));
  b.add('grass', flat(900, 700, 480, -0.04, L + 480));
  b.add('water', flat(6000, 1600, 0, -0.05, 2100));
  for (const x of [-9, 9]) b.add('lineYellow', flat(0.5, 110, x, -0.01, L + 56));

  // launch pad ~900 m away
  const pz = L + 900;
  b.add('padConcrete', xform(box(120, 9, 120), { y: 4.5, z: pz }));
  b.add('padConcrete', xform(box(40, 9, 90), { y: 3.2, z: pz - 90, rx: -0.1 }));
  // launch tower (lattice impression: stacked frames)
  for (let y = 9; y < 110; y += 10) {
    b.add('distantGrey', xform(box(13, 0.9, 13), { x: -24, y, z: pz }));
  }
  for (const [dx, dz] of [[-6, -6], [6, -6], [-6, 6], [6, 6]]) {
    b.add('distantGrey', xform(box(1.2, 104, 1.2), { x: -24 + dx, y: 60, z: pz + dz }));
  }
  b.add('distantGrey', xform(box(1.0, 26, 1.0), { x: -24, y: 124, z: pz }));
  for (const y of [40, 66, 88]) b.add('distantGrey', xform(box(20, 2, 3), { x: -12, y, z: pz }));
  // a rocket waiting on the pad
  b.add('distantOrange', xform(cyl(4.2, 4.2, 62, 20), { y: 9 + 33, z: pz }));
  b.add('distantWhite', xform(cyl(2.6, 4.2, 9, 20), { y: 9 + 68.5, z: pz }));
  b.add('distantWhite', xform(cyl(2.6, 2.6, 14, 20), { y: 9 + 80, z: pz }));
  b.add('distantWhite', xform(new THREE.ConeGeometry(2.6, 9, 20), { y: 9 + 91.5, z: pz }));
  for (const sx of [-1, 1]) {
    b.add('distantWhite', xform(cyl(1.9, 1.9, 50, 14), { x: sx * 6.2, y: 9 + 26, z: pz }));
    b.add('distantWhite', xform(new THREE.ConeGeometry(1.9, 6, 14), { x: sx * 6.2, y: 9 + 54, z: pz }));
  }
  // lightning masts
  for (const [dx, dz] of [[-70, -60], [70, -60], [0, 80]]) {
    b.add('distantGrey', xform(cyl(0.7, 1.6, 150, 8), { x: dx, y: 75, z: pz + dz }));
  }
  // water tower + low buildings + tree line
  b.add('distantWhite', xform(new THREE.SphereGeometry(11, 16, 12), { x: 130, y: 62, z: pz - 40, s: [1, 0.75, 1] }));
  b.add('distantGrey', xform(cyl(1.6, 2.4, 56, 8), { x: 130, y: 28, z: pz - 40 }));
  b.add('distantWhite', xform(box(120, 60, 90), { x: -420, y: 30, z: L + 520 }));
  b.add('distantGrey', xform(box(60, 22, 50), { x: -330, y: 11, z: L + 470 }));
  b.add('distantWhite', xform(box(70, 16, 40), { x: 300, y: 8, z: L + 380 }));
  b.add('distantGrey', xform(box(34, 12, 30), { x: 240, y: 6, z: L + 300 }));
  for (let i = 0; i < 40; i++) {
    const x = -1500 + i * 78 + Math.sin(i * 7.3) * 20;
    b.add('trees', xform(box(84, 14 + Math.sin(i * 3.1) * 5, 30), { x, y: 6, z: 1250 + Math.sin(i * 1.7) * 30 }));
  }
  const g = b.build(worldMaterial, false);
  group.add(g);
  return group;
}
