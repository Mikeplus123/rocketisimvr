/**
 * The shader on every cockpit display: scanlines, slight chromatic aberration,
 * noise and a glass reflection; storm surges add tearing, rolling bars, colour
 * split and static. It shows either a canvas (instrument pages) or the camera
 * feeds (one, or four in a quad view) with a label overlay.
 */
import * as THREE from 'three';
import { patchLogDepth } from '../core/logdepth';

const VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vN = normalize(mat3(modelMatrix) * normal);
    vV = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform sampler2D uMap1;
  uniform sampler2D uMap2;
  uniform sampler2D uMap3;
  uniform sampler2D uOverlay;
  uniform float uTime;
  uniform float uOn;
  uniform float uGlitch;
  uniform float uGain;
  uniform float uFeed;
  uniform float uLines;
  uniform float uBright;
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vV;
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  vec3 pick(vec2 uv) {
    if (uFeed < 0.5) return texture2D(uMap, uv).rgb;
    vec3 c;
    if (uFeed > 1.5) {
      vec2 f = fract(uv * 2.0);
      bool right = uv.x >= 0.5;
      if (uv.y >= 0.5) c = right ? texture2D(uMap1, f).rgb : texture2D(uMap, f).rgb;
      else c = right ? texture2D(uMap3, f).rgb : texture2D(uMap2, f).rgb;
      // thin divider between the four pictures
      c *= smoothstep(0.0, 0.012, abs(uv.x - 0.5)) * smoothstep(0.0, 0.016, abs(uv.y - 0.5));
    } else {
      c = texture2D(uMap, uv).rgb;
    }
    // a small camera sensor: auto gain, soft shoulder, a little washed out
    c = max(c, vec3(0.0)) * uGain;
    c = c / (1.0 + c);
    float l = dot(c, vec3(0.3, 0.59, 0.11));
    c = mix(vec3(l), c, 0.82) * 1.25;
    vec4 o = texture2D(uOverlay, uv);
    return mix(c, o.rgb, o.a);
  }
  void main() {
    float g = uGlitch;
    vec2 uv = vUv;
    // storm: torn lines and a slow vertical roll
    float line = floor(uv.y * 72.0);
    float torn = step(0.7, hash(vec2(floor(uTime * 13.0), line * 0.37)));
    uv.x += (hash(vec2(line, floor(uTime * 24.0))) - 0.5) * 0.14 * g * torn;
    uv.y = fract(uv.y + step(0.6, g) * 0.07 * sin(uTime * 2.7));
    uv = clamp(uv, 0.001, 0.999);
    float ca = 0.0012 + 0.014 * g;
    vec3 c = vec3(pick(uv + vec2(ca, 0.0)).r, pick(uv).g, pick(uv - vec2(ca, 0.0)).b);
    c *= 0.9 + 0.1 * sin(vUv.y * uLines * 3.14159);
    float bar = 1.0 - smoothstep(0.0, 0.09, abs(fract(vUv.y * 0.9 - uTime * 0.31) - 0.5));
    c *= 1.0 - 0.45 * bar * g;
    c += (hash(vUv * vec2(640.0, 480.0) + fract(uTime) * 91.0) - 0.5) * (0.03 + 0.55 * g);
    vec2 d = vUv - 0.5;
    c *= 1.0 - 0.7 * dot(d, d);
    c = max(c, vec3(0.0)) * uOn * uBright;
    // glass: a soft window reflection and a rim that catches the cabin light
    float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0);
    float sheen = smoothstep(0.5, 1.0, vUv.y + (vUv.x - 0.5) * 0.4) * 0.02;
    c += vec3(0.7, 0.85, 1.0) * (fres * 0.1 + sheen);
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

let blank: THREE.DataTexture | null = null;
function blankTex(): THREE.DataTexture {
  if (!blank) {
    blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    blank.needsUpdate = true;
  }
  return blank;
}

export interface ScreenMat {
  mat: THREE.ShaderMaterial;
  u: Record<string, THREE.IUniform>;
}

/** @param map the picture (a canvas texture); feeds are set later through the uniforms */
export function screenMaterial(map: THREE.Texture, lines = 192): ScreenMat {
  const b = blankTex();
  const u: Record<string, THREE.IUniform> = {
    uMap: { value: map }, uMap1: { value: b }, uMap2: { value: b }, uMap3: { value: b }, uOverlay: { value: b },
    uTime: { value: 0 }, uOn: { value: 0 }, uGlitch: { value: 0 }, uGain: { value: 1.5 }, uFeed: { value: 0 },
    uLines: { value: lines }, uBright: { value: 1.25 },
  };
  const mat = patchLogDepth(new THREE.ShaderMaterial({ uniforms: u, vertexShader: VERT, fragmentShader: FRAG }));
  return { mat, u };
}
