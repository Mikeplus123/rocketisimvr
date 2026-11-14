export default async ({ g, ev, page }) => {
  await g('start', 'normal'); await g('skipWake'); await g('step', 0.2); await g('toFacility'); await page.waitForTimeout(4200);
  await g('pose', 46.6, 61.2, 2.3, 0, 0); await g('step', 0.3);
  console.log(await ev(() => {
    const sc = window.__game.game.render.scene; const res = {};
    sc.children.forEach((c, i) => {
      let meshes = 0, inst = 0; const mats = new Set(); const geos = new Map();
      c.traverse((o) => { if (!o.isMesh) return; meshes++; if (o.isInstancedMesh) inst++; mats.add(o.material.uuid); const k = o.geometry.uuid; geos.set(k, (geos.get(k) || 0) + 1); });
      let rep = 0; for (const v of geos.values()) if (v > 1) rep += v;
      if (meshes > 15) res[(c.name || c.type) + '#' + i] = { meshes, inst, mats: mats.size, sharedGeoMeshes: rep };
    });
    return JSON.stringify(res);
  }));
};
