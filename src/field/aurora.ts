/**
 * Night sky with the storm's aurora: dusk glow low in the west, stars and
 * animated green / red curtains (layered sky-plane bands, cheap enough for an
 * integrated GPU). Used by the field and seen through the facility doors.
 */
import * as THREE from 'three';

const VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 p = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
    gl_Position = p.xyww;
  }
`;

const FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uStrength;
  uniform vec3 uHorizon;
  uniform vec3 uZenith;
  varying vec3 vDir;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  // one folding band on the sky plane
  float band(vec2 q, float t, float c, float seed) {
    float centre = c + 14.0 * sin(q.x * 0.018 + t * 0.06 + seed) + 9.0 * noise(vec2(q.x * 0.035 + seed, t * 0.05));
    float d = q.y - centre;
    // sharp lower edge, softer upper fade (curtains hang down)
    return d < 0.0 ? exp(-d * d * 0.05) : exp(-d * 0.22);
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.45));
    // last dusk glow, low in the west-south-west
    vec3 flat_ = normalize(vec3(d.x, 0.0, d.z) + 1e-5);
    float west = max(dot(flat_, normalize(vec3(-1.0, 0.0, 0.45))), 0.0);
    col += vec3(0.20, 0.055, 0.02) * pow(west, 5.0) * exp(-max(h, 0.0) * 10.0);

    if (h > 0.0) {
      // stars
      vec3 sd = d * 420.0;
      vec2 cell = floor(sd.xz + sd.y * 0.37);
      float s = hash(cell + floor(sd.y));
      float star = smoothstep(0.9975, 1.0, s) * (0.6 + 0.4 * sin(uTime * 3.0 + s * 90.0));
      col += vec3(0.9, 0.95, 1.0) * star * smoothstep(0.02, 0.25, h) * 0.9;

      // aurora curtains: layers at increasing height (red on top)
      float t = uTime;
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 16; i++) {
        float fi = float(i);
        float hgt = 1.0 + fi * 0.085;
        vec2 q = d.xz * (hgt / (h + 0.035)) * 9.0;
        float b = band(q, t, -26.0, 0.0) + 0.75 * band(q.yx * vec2(1.0, -1.0), t * 1.2, 22.0, 3.1) + 0.5 * band(q, t * 0.8, 6.0, 7.7);
        float rays = 0.45 + 0.55 * noise(vec2(q.x * 0.55 + q.y * 0.2 + t * 0.35, fi * 0.15));
        float k = fi / 15.0;
        vec3 c = mix(vec3(0.12, 1.0, 0.42), vec3(0.95, 0.1, 0.32), smoothstep(0.3, 0.95, k));
        acc += c * b * rays * exp(-fi * 0.13);
      }
      float a = smoothstep(0.0, 0.12, h) * uStrength;
      col += acc * 0.06 * a;
      // the aurora lights the haze near the horizon a little
      col += vec3(0.02, 0.07, 0.04) * a * exp(-h * 6.0);
    } else {
      col = mix(col, uHorizon, smoothstep(0.0, -0.06, h));
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

export const NIGHT_HORIZON = new THREE.Color(0.03, 0.04, 0.05);
export const NIGHT_ZENITH = new THREE.Color(0.004, 0.007, 0.018);

export interface AuroraSky {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  update(time: number): void;
}

export function buildAuroraSky(strength = 1): AuroraSky {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uStrength: { value: strength },
      uHorizon: { value: NIGHT_HORIZON.clone() },
      uZenith: { value: NIGHT_ZENITH.clone() },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return {
    mesh,
    material,
    update(time: number) {
      material.uniforms.uTime.value = time;
    },
  };
}
