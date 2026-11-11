/** Materials used by the hangar and its props (in addition to the part library). */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { concreteTextures, corrugatedTextures, hazardTexture, textTexture } from '../parts/textures';
import { resolveMaterial } from '../parts/materials';

let lib: Record<string, THREE.Material> | null = null;

function build(): Record<string, THREE.Material> {
  const C = CONFIG.colors;
  const concrete = concreteTextures();
  const corr = corrugatedTextures();
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  const hazardFloor = hazardTexture();
  return {
    floor: std({ color: 0xb4b8bc, map: concrete.map, normalMap: concrete.normalMap, roughnessMap: concrete.roughnessMap, roughness: 1.0, metalness: 0.0, normalScale: new THREE.Vector2(0.5, 0.5), envMapIntensity: 0.35 }),
    apron: std({ color: 0xa9a59c, map: concrete.map, normalMap: concrete.normalMap, roughness: 0.9, metalness: 0 }),
    wall: std({ color: 0xeef1f3, map: corr.map, normalMap: corr.normalMap, roughness: 0.7, metalness: 0.05, normalScale: new THREE.Vector2(0.55, 0.55) }),
    wallBase: std({ color: 0x5f7486, roughness: 0.6, metalness: 0.2 }),
    roof: std({ color: 0xd4d9dd, map: corr.map, normalMap: corr.normalMap, roughness: 0.7, metalness: 0.05, normalScale: new THREE.Vector2(0.5, 0.5) }),
    beam: std({ color: 0xdde2e6, roughness: 0.5, metalness: 0.4 }),
    beamDark: std({ color: 0x55606b, roughness: 0.5, metalness: 0.6 }),
    towerSteel: std({ color: 0xb5412c, roughness: 0.55, metalness: 0.45 }),
    craneYellow: std({ color: C.safetyYellow, roughness: 0.5, metalness: 0.35 }),
    grating: std({ color: 0x4a5058, roughness: 0.6, metalness: 0.7 }),
    hazardFloor: std({ color: 0xffffff, map: hazardFloor, roughness: 0.7, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    lineYellow: std({ color: 0xe9b20a, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    lineWhite: std({ color: 0xe8ebee, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    lineBlue: std({ color: 0x3f7fb5, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    window: std({ color: 0x9fc4e8, emissive: 0xcfe6ff, emissiveIntensity: 1.25, roughness: 0.2, metalness: 0 }),
    crateWood: std({ color: 0xb08a5a, roughness: 0.85, metalness: 0 }),
    crateBlue: std({ color: 0x2f5f8a, roughness: 0.55, metalness: 0.3 }),
    crateGrey: std({ color: 0x8b939b, roughness: 0.55, metalness: 0.4 }),
    rubber: std({ color: 0x1a1b1d, roughness: 0.9, metalness: 0 }),
    cone: std({ color: 0xf26a1b, roughness: 0.6, metalness: 0 }),
    padConcrete: std({ color: 0x8f949a, roughness: 0.8, metalness: 0.05 }),
    sand: std({ color: 0xb7ab8a, roughness: 1, metalness: 0 }),
    grass: std({ color: 0x6f8a55, roughness: 1, metalness: 0 }),
    water: std({ color: 0x4f86b0, roughness: 0.25, metalness: 0.2 }),
    distantWhite: std({ color: 0xeeeeea, roughness: 0.7 }),
    distantGrey: std({ color: 0x8d949b, roughness: 0.8 }),
    distantOrange: std({ color: 0xc8642a, roughness: 0.9 }),
    trees: std({ color: 0x3f5a3a, roughness: 1 }),
  };
}

/** Painted text on a wall or floor (transparent quad). */
const paintCache = new Map<string, THREE.Material>();
function paint(text: string, color: string): THREE.Material {
  const key = `${text}|${color}`;
  let m = paintCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      map: textTexture(text, color, { font: '800 70px "Segoe UI", Arial, sans-serif' }),
      transparent: true, alphaTest: 0.25, roughness: 0.7,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    paintCache.set(key, m);
  }
  return m;
}

export function paintAspect(text: string, color: string): number {
  return (textTexture(text, color, { font: '800 70px "Segoe UI", Arial, sans-serif' }).userData as { aspect: number }).aspect;
}

/** Resolves world keys, `paint:TEXT|#color` keys, then falls back to the part library. */
export function worldMaterial(key: string): THREE.Material {
  if (!lib) lib = build();
  if (key.startsWith('paint:')) {
    const [text, color] = key.slice(6).split('|');
    return paint(text, color || '#2b3a4a');
  }
  return lib[key] ?? resolveMaterial(key);
}

/** Multiplies a geometry's UVs so a texture tiles in real-world units. */
export function tileUV<T extends THREE.BufferGeometry>(g: T, su: number, sv: number): T {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  return g;
}
