/**
 * The blueprint hologram look: additive blue with scanlines, a faint grid,
 * a fresnel rim and a gentle flicker. Used for ghosts, node markers and
 * every in-world information screen.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { patchLogDepth } from '../core/logdepth';

/** Shared clock; the game loop advances `value` every frame. */
export const holoTime = { value: 0 };

const VERT = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vView = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uIntensity;
  uniform float uSolid;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    float fres = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.0);
    float scan = 0.72 + 0.28 * sin(vWorld.y * 42.0 - uTime * 2.6);
    float sweep = smoothstep(0.96, 1.0, sin(vWorld.y * 0.9 - uTime * 1.4));
    float flicker = 0.93 + 0.07 * sin(uTime * 31.0) * sin(uTime * 12.7 + 1.3);
    float a = (0.16 + fres * 0.85 + sweep * 0.35) * scan * flicker * uOpacity;
    if (uSolid > 0.5) {
      // normal blending: a tinted glass that still reads on white surfaces
      float s = clamp(0.32 + a * 0.6, 0.0, 0.85) * uOpacity;
      gl_FragColor = vec4(uColor * (0.75 + fres * 0.9 + sweep * 0.4) * scan, s);
    } else {
      gl_FragColor = vec4(uColor * uIntensity * a, a);
    }
  }
`;

export interface HoloOptions {
  color?: number;
  opacity?: number;
  intensity?: number;
  depthTest?: boolean;
  /** Normal blending with a minimum opacity: visible on bright surfaces (ghosts, markers). */
  solid?: boolean;
}

/** Hologram surface material for 3D shapes (ghost parts, markers). */
export function makeHoloMaterial(opts: HoloOptions = {}): THREE.ShaderMaterial {
  return patchLogDepth(new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(opts.color ?? CONFIG.colors.holo) },
      uTime: holoTime,
      uOpacity: { value: opts.opacity ?? 1 },
      uIntensity: { value: opts.intensity ?? 1.9 },
      uSolid: { value: opts.solid ? 1 : 0 },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    blending: opts.solid ? THREE.NormalBlending : THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: opts.depthTest ?? true,
    side: THREE.DoubleSide,
  }));
}

const SCREEN_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uIntensity;
  uniform float uLines;
  varying vec2 vUv;
  void main() {
    vec4 tex = texture2D(uMap, vUv);
    float scan = 0.86 + 0.14 * sin(vUv.y * uLines - uTime * 3.0);
    float flicker = 0.95 + 0.05 * sin(uTime * 29.0) * sin(uTime * 11.3);
    float sweep = 1.0 + 0.25 * smoothstep(0.985, 1.0, sin(vUv.y * 3.0 - uTime * 0.8));
    vec3 col = tex.rgb * scan * flicker * sweep * uIntensity * uOpacity;
    gl_FragColor = vec4(col, 1.0);
  }
`;

/** Additive hologram screen showing a (canvas) texture. Black = transparent. */
export function makeHoloScreenMaterial(map: THREE.Texture, intensity = 1.5, lines = 700): THREE.ShaderMaterial {
  return patchLogDepth(new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
      uTime: holoTime,
      uOpacity: { value: 1 },
      uIntensity: { value: intensity },
      uLines: { value: lines },
    },
    vertexShader: VERT,
    fragmentShader: SCREEN_FRAG,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
}

/** Shared ghost materials (good = blueprint blue, bad = red). */
let ghostGood: THREE.ShaderMaterial | null = null;
let ghostBad: THREE.ShaderMaterial | null = null;

export function ghostMaterial(ok: boolean): THREE.ShaderMaterial {
  if (!ghostGood) ghostGood = makeHoloMaterial({ opacity: 0.8, depthTest: false, solid: true });
  if (!ghostBad) ghostBad = makeHoloMaterial({ color: CONFIG.colors.bad, opacity: 0.8, depthTest: false, solid: true });
  return ok ? ghostGood : ghostBad;
}
