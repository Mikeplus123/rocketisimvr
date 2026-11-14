/**
 * Turns a part definition into Three.js objects. Geometry is built once per
 * part type and shared by every instance (and by hologram ghosts).
 */
import * as THREE from 'three';
import { getDef } from './catalog';
import type { PartDef } from './types';
import { resolveMaterial } from './materials';
import { ghostMaterial } from './hologram';
import type { PartBuilder } from './builders/common';
import { hydrogen, kerosene } from './builders/tanks';
import { frost, hammer, spark, thumper, whisper } from './builders/engines';
import { adapter, interstage, radialSeparator, stackSeparator } from './builders/structure';
import { capsule, computerAdvanced, computerBasic, fairing, fin, noseM, noseS, rcs, satellite } from './builders/misc';

import { antennaSmall, battery, dishBig, earthCamera, magnetometer, radDetector, solarPanel, supplyRing } from './builders/extras';

import { airlock, capsule2, capsule4, commandDeck, cupola, habitat, scienceLab } from './builders/crew';

/** Mesh builder per part id. A new part only needs an entry here + in the catalog. */
const BUILDERS: Record<string, PartBuilder> = {
  'tank-kero-s': kerosene('KT-S'),
  'tank-kero-m': kerosene('KT-M'),
  'tank-kero-l': kerosene('KT-L'),
  'tank-hydro-m': hydrogen('HT-M'),
  'tank-hydro-l': hydrogen('HT-L'),
  'engine-spark': spark,
  'engine-hammer': hammer,
  'engine-frost': frost,
  'engine-thumper': thumper,
  'engine-whisper': whisper,
  'sep-stack-s': stackSeparator,
  'sep-stack-m': stackSeparator,
  'sep-radial': radialSeparator,
  'adapter-s-m': adapter,
  'adapter-m-l': adapter,
  'interstage-m': interstage,
  fin,
  rcs,
  'nose-s': noseS,
  capsule,
  'nose-m': noseM,
  'fairing-m': fairing,
  'sat-small': satellite,
  'computer-basic': computerBasic,
  'computer-advanced': computerAdvanced,
  'solar-panel': solarPanel,
  battery,
  'antenna-small': antennaSmall,
  'dish-big': dishBig,
  magnetometer,
  'earth-camera': earthCamera,
  'rad-detector': radDetector,
  'supply-ring': supplyRing,
  'capsule-2': capsule2,
  'capsule-4': capsule4,
  'command-deck': commandDeck,
  habitat,
  cupola,
  airlock,
  'science-lab': scienceLab,
};

interface CachedGeo {
  main: Map<string, THREE.BufferGeometry>;
  shroud?: Map<string, THREE.BufferGeometry>;
}

const cache = new Map<string, CachedGeo>();

function geometryFor(def: PartDef): CachedGeo {
  let c = cache.get(def.id);
  if (!c) {
    const builder = BUILDERS[def.id.split('#')[0]];
    if (!builder) throw new Error(`No mesh builder for part ${def.id}`);
    const built = builder(def);
    c = { main: built.main.merged(), shroud: built.shroud?.merged() };
    cache.set(def.id, c);
  }
  return c;
}

function meshes(geo: Map<string, THREE.BufferGeometry>, ghost: THREE.Material | null): THREE.Group {
  const g = new THREE.Group();
  for (const [key, geom] of geo) {
    const decal = key.startsWith('decal:');
    if (ghost && decal) continue;
    const mesh = new THREE.Mesh(geom, ghost ?? resolveMaterial(key));
    mesh.castShadow = !ghost && !decal;
    mesh.receiveShadow = !ghost;
    if (ghost) mesh.renderOrder = 20;
    g.add(mesh);
  }
  return g;
}

/** Simple invisible collision shape used for the centre-screen raycast. */
function pickGeometry(def: PartDef): THREE.BufferGeometry {
  switch (def.id) {
    case 'fin':
      return new THREE.BoxGeometry(0.2, def.height, 1.3).translate(0, 0, 0.65);
    case 'rcs':
      return new THREE.BoxGeometry(0.36, def.height, 0.3).translate(0, 0, 0.13);
    case 'sep-radial':
      return new THREE.BoxGeometry(0.4, def.height, 0.3).translate(0, 0, 0.12);
    case 'sat-small':
      return new THREE.BoxGeometry(2.4, def.height, 0.9);
    default:
      return new THREE.CylinderGeometry(def.radius, def.radius, def.height, 14);
  }
}

const pickMaterial = new THREE.MeshBasicMaterial({ visible: false });
const pickGeoCache = new Map<string, THREE.BufferGeometry>();

export interface PartView {
  uid: string;
  def: PartDef;
  /** Root object: position this to place the part. */
  group: THREE.Group;
  /** Auto-interstage skirt (engines only); hidden unless something hangs below. */
  shroud: THREE.Group | null;
  /** Invisible raycast target; userData.uid identifies the part. */
  pick: THREE.Mesh;
}

export function createPartView(uid: string, defId: string): PartView {
  const def = getDef(defId);
  const geo = geometryFor(def);
  const group = new THREE.Group();
  group.name = `part:${defId}`;
  group.add(meshes(geo.main, null));
  let shroud: THREE.Group | null = null;
  if (geo.shroud) {
    shroud = meshes(geo.shroud, null);
    shroud.visible = false;
    group.add(shroud);
  }
  let pg = pickGeoCache.get(def.id);
  if (!pg) pickGeoCache.set(def.id, (pg = pickGeometry(def)));
  const pick = new THREE.Mesh(pg, pickMaterial);
  pick.userData.uid = uid;
  group.add(pick);
  return { uid, def, group, shroud, pick };
}

/** Plain visual model (icons, crates). */
export function createPartModel(defId: string): THREE.Group {
  return meshes(geometryFor(getDef(defId)).main, null);
}

/** Hologram ghost of a part, sharing its geometry. */
export function createGhost(defId: string): THREE.Group {
  const g = meshes(geometryFor(getDef(defId)).main, ghostMaterial(true));
  g.name = `ghost:${defId}`;
  return g;
}

export function setGhostOk(ghost: THREE.Object3D, ok: boolean): void {
  const mat = ghostMaterial(ok);
  ghost.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = mat;
  });
}

/** Builds every part once so there is no hitch the first time one appears. */
export function warmUpParts(ids: string[]): void {
  ids.forEach((id) => geometryFor(getDef(id)));
}
