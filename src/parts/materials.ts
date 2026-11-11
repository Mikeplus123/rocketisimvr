/**
 * Shared PBR material library ("blueprint realism": clean real-world
 * surfaces). Materials are created once and shared by every mesh.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import {
  brushedTextures, carbonTextures, foamTextures, foilNormal, hazardTexture, heatGradientTexture,
  panelTextures, solarTexture, textTexture,
} from './textures';

export type MatKey =
  | 'enamel' | 'enamelSmooth' | 'aluminum' | 'steel' | 'darkMetal' | 'nozzle' | 'nozzleInner'
  | 'foam' | 'carbon' | 'hazard' | 'black' | 'gold' | 'solar' | 'red' | 'blue' | 'yellow'
  | 'led' | 'copper' | 'ionGlow' | 'lampGlow' | 'beacon';

let lib: Record<MatKey, THREE.Material> | null = null;
const decals = new Map<string, THREE.Material>();

function build(): Record<MatKey, THREE.Material> {
  const C = CONFIG.colors;
  const panel = panelTextures();
  const brushed = brushedTextures();
  const foam = foamTextures();
  const carbon = carbonTextures();
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  return {
    enamel: std({ color: C.enamel, map: panel.map, normalMap: panel.normalMap, roughness: 0.4, metalness: 0.08 }),
    enamelSmooth: std({ color: C.enamel, roughness: 0.34, metalness: 0.05 }),
    aluminum: std({ color: C.aluminum, map: brushed.map, normalMap: brushed.normalMap, roughness: 0.36, metalness: 0.92 }),
    steel: std({ color: C.steel, roughness: 0.5, metalness: 0.8 }),
    darkMetal: std({ color: 0x2c3036, roughness: 0.46, metalness: 0.85 }),
    nozzle: std({ color: 0xffffff, map: heatGradientTexture(), roughness: 0.34, metalness: 0.92 }),
    nozzleInner: std({ color: 0x141518, roughness: 0.85, metalness: 0.3, side: THREE.BackSide }),
    foam: std({ color: 0xffffff, map: foam.map, normalMap: foam.normalMap, roughness: 0.95, metalness: 0 }),
    carbon: std({ color: 0x9aa0a8, map: carbon.map, normalMap: carbon.normalMap, roughness: 0.42, metalness: 0.35 }),
    hazard: std({ color: 0xffffff, map: hazardTexture(), roughness: 0.6, metalness: 0.1 }),
    black: std({ color: 0x16181b, roughness: 0.7, metalness: 0.2 }),
    gold: std({ color: 0xd9a441, normalMap: foilNormal(), roughness: 0.32, metalness: 1.0 }),
    solar: std({ color: 0xffffff, map: solarTexture(), roughness: 0.22, metalness: 0.5 }),
    red: std({ color: 0xc23b2e, roughness: 0.5, metalness: 0.15 }),
    blue: std({ color: 0x2f6aa3, roughness: 0.45, metalness: 0.2 }),
    yellow: std({ color: C.safetyYellow, roughness: 0.55, metalness: 0.15 }),
    copper: std({ color: 0xb87333, roughness: 0.38, metalness: 1.0 }),
    led: std({ color: 0x0a1a24, emissive: C.holo, emissiveIntensity: 4, roughness: 0.4 }),
    ionGlow: std({ color: 0x06121a, emissive: 0x58c8ff, emissiveIntensity: 2.2, roughness: 0.5 }),
    lampGlow: std({ color: 0xffffff, emissive: 0xffe2b8, emissiveIntensity: 3.2, roughness: 0.6 }),
    beacon: std({ color: 0x3a1c00, emissive: 0xff9a1f, emissiveIntensity: 3.5, roughness: 0.4 }),
  };
}

export function materials(): Record<MatKey, THREE.Material> {
  if (!lib) lib = build();
  return lib;
}

/** Material for a stencil-text decal ("FUEL", "DANGER", part codes). */
export function decalMaterial(text: string, color = '#16181c', box = false): THREE.Material {
  const key = `${text}|${color}|${box}`;
  let m = decals.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      map: textTexture(text, color, { box }),
      transparent: true,
      alphaTest: 0.3,
      roughness: 0.6,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    decals.set(key, m);
  }
  return m;
}

/** Aspect ratio (w/h) of a decal's text texture. */
export function decalAspect(text: string, color = '#16181c', box = false): number {
  return (textTexture(text, color, { box }).userData as { aspect: number }).aspect;
}

/**
 * Resolves a material key. Keys starting with "decal:" are stencil decals in
 * the form `decal:TEXT|#color|box`.
 */
export function resolveMaterial(key: string): THREE.Material {
  if (key.startsWith('decal:')) {
    const [text, color, box] = key.slice(6).split('|');
    return decalMaterial(text, color || '#16181c', box === 'box');
  }
  const m = materials()[key as MatKey];
  if (!m) throw new Error(`Unknown material: ${key}`);
  return m;
}
