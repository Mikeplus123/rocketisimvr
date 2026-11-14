/**
 * Build-time static batching: merges every plain mesh under `root` that shares a
 * material (and shadow flags / attribute layout) into one mesh, baked relative to
 * `root`. Run once while building, never during play. Objects in `skip` (and
 * their subtrees), instanced / skinned meshes, multi-material meshes and anything
 * with `userData.dynamic` are left alone, so animated / interactive things keep working.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** `?nomerge`: keep every prop separate (the layout lint needs them one by one). */
const OFF = typeof location !== 'undefined' && new URLSearchParams(location.search).has('nomerge');

export function mergeStatic(root: THREE.Object3D, skip: Set<THREE.Object3D> = new Set()): number {
  if (OFF) return 0;
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map<string, THREE.Mesh[]>();
  const visit = (o: THREE.Object3D, hidden: boolean): void => {
    if (skip.has(o) || o.userData.dynamic) return;
    hidden = hidden || !o.visible;
    const m = o as THREE.Mesh;
    if (m.isMesh && !hidden && !(m as THREE.InstancedMesh).isInstancedMesh && !(m as THREE.SkinnedMesh).isSkinnedMesh && !Array.isArray(m.material) && m.children.length === 0) {
      const g = m.geometry;
      const attrs = Object.keys(g.attributes).sort().map((k) => `${k}${g.attributes[k].itemSize}${g.attributes[k].normalized ? 'n' : ''}`).join(',');
      const mat = m.material as THREE.Material;
      if (mat.visible !== false && Object.keys(g.morphAttributes).length === 0 && m.matrixWorld.determinant() > 0) {
        const key = `${mat.uuid}|${m.castShadow}|${m.receiveShadow}|${m.renderOrder}|${m.layers.mask}|${attrs}|${g.index ? 1 : 0}`;
        let list = buckets.get(key);
        if (!list) buckets.set(key, (list = []));
        list.push(m);
      }
    }
    for (const c of o.children.slice()) visit(c, hidden);
  };
  for (const c of root.children.slice()) visit(c, false);
  let removed = 0;
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const geos = list.map((m) => {
      const g = m.geometry.clone();
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
      return g;
    });
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) continue;
    const src = list[0];
    const out = new THREE.Mesh(merged, src.material);
    out.castShadow = src.castShadow;
    out.receiveShadow = src.receiveShadow;
    out.renderOrder = src.renderOrder;
    out.layers.mask = src.layers.mask;
    out.name = `merged:${(src.material as THREE.Material).name || src.name}`;
    root.add(out);
    for (const m of list) m.removeFromParent();
    removed += list.length - 1;
  }
  return removed;
}
