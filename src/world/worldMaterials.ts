/** Materials used by the hangar and its props (in addition to the part library). */
import * as THREE from 'three';
import { concreteTextures, corrugatedTextures, hazardTexture, textTexture } from '../parts/textures';
import { resolveMaterial } from '../parts/materials';
import { LIB } from './materials';

let lib: Record<string, THREE.Material> | null = null;

function build(): Record<string, THREE.Material> {
  const concrete = concreteTextures();
  const corr = corrugatedTextures();
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  const hazardFloor = hazardTexture();
  const L = LIB();
  return {
    ...L,
    floor: std({ color: 0xb4b8bc, map: concrete.map, normalMap: concrete.normalMap, roughnessMap: concrete.roughnessMap, roughness: 1.0, metalness: 0.0, normalScale: new THREE.Vector2(0.5, 0.5), envMapIntensity: 0.35 }),
    apron: L.concrete,
    wall: std({ color: 0xeef1f3, map: corr.map, normalMap: corr.normalMap, roughness: 0.7, metalness: 0.05, normalScale: new THREE.Vector2(0.55, 0.55) }),
    wallBase: L.graphite,
    roof: std({ color: 0xd4d9dd, map: corr.map, normalMap: corr.normalMap, roughness: 0.7, metalness: 0.05, normalScale: new THREE.Vector2(0.5, 0.5) }),
    beam: L.paintGray,
    beamDark: L.graphite,
    towerSteel: L.paintGray,
    craneYellow: L.safetyYellow,
    grating: L.darkMetal,
    hazardFloor: std({ color: 0xffffff, map: hazardFloor, roughness: 0.7, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    lineYellow: std({ color: 0xe9b20a, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    lineWhite: std({ color: 0xe8ebee, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    lineBlue: std({ color: 0x2f8fc0, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    window: std({ color: 0x9fc4e8, emissive: 0xcfe6ff, emissiveIntensity: 1.25, roughness: 0.2, metalness: 0 }),
    crateWood: L.grayGrime,
    crateBlue: L.trimGraphite,
    crateGrey: L.paintGray,
    rubber: L.rubber,
    cone: L.safetyOrange,
    padConcrete: L.concrete,
    sand: std({ color: 0xb7ab8a, roughness: 1, metalness: 0 }),
    grass: std({ color: 0x6f8a55, roughness: 1, metalness: 0 }),
    water: std({ color: 0x4f86b0, roughness: 0.25, metalness: 0.2 }),
    distantWhite: L.enamelGrime,
    distantGrey: L.paintGray,
    distantOrange: L.safetyOrange,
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
