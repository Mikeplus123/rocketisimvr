/**
 * Layout lint (dev): Q='debug&nomerge' GPU=1 node scripts/shot.mjs scripts/scenes/lint.mjs
 * Units = kit model groups (a group made only of meshes) and single meshes, < 4.5 m, in the facility containers.
 * Reports: overlaps deeper than 5 cm on all three axes, and props with nothing under them (floating).
 */
export default async ({ g, ev, page }) => {
  await g('start', 'normal'); await g('skipWake'); await g('step', 0.2); await g('toFacility'); await page.waitForTimeout(4500);
  const out = await ev(() => {
    const T = window.__THREE__lint;
    const gm = window.__game.game;
    const sc = gm.render.scene;
    const units = [];
    const box = (o) => {
      const b = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
      o.updateMatrixWorld(true);
      o.traverse((m) => {
        if (!m.isMesh || m.isInstancedMesh || !m.geometry) return;
        if (m.material && m.material.visible === false) return;
        m.geometry.computeBoundingBox();
        const bb = m.geometry.boundingBox;
        for (let i = 0; i < 8; i++) {
          const v = [i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z];
          const e = m.matrixWorld.elements;
          const w = [e[0] * v[0] + e[4] * v[1] + e[8] * v[2] + e[12], e[1] * v[0] + e[5] * v[1] + e[9] * v[2] + e[13], e[2] * v[0] + e[6] * v[1] + e[10] * v[2] + e[14]];
          for (let k = 0; k < 3; k++) { b.min[k] = Math.min(b.min[k], w[k]); b.max[k] = Math.max(b.max[k], w[k]); }
        }
      });
      return b;
    };
    const named = (o) => { const m = o.isMesh ? o : o.children[0]; const mat = m && m.material ? (m.material.name || m.material.type) + '/' + (m.material.color ? m.material.color.getHexString() : '') : ''; return (o.name || mat || '?') + '@' + o.id; };
    const consider = (o, depth) => {
      if (o.name && o.name.startsWith('merged')) return;
      const meshesOnly = o.children.length > 0 && o.children.every((c) => c.isMesh && !c.isInstancedMesh);
      if ((o.isMesh && !o.isInstancedMesh) || (o.isGroup && meshesOnly)) {
        const b = box(o);
        b.obj = o;
        const size = [0, 1, 2].map((k) => b.max[k] - b.min[k]);
        if (Math.max(...size) < 4.5 && Math.max(...size) > 0.15) units.push({ id: named(o), b, size });
        return;
      }
      if (depth < 4) o.children.forEach((c) => consider(c, depth + 1));
    };
    const wing = sc.children.find((c) => c.name === 'wing');
    wing.children.forEach((c) => { if (c.name.startsWith('zone-')) c.children.forEach((cc) => consider(cc, 0)); });
    Object.values(gm.world.rooms.interiors).forEach((gr) => gr.children.forEach((c) => consider(c, 0)));
    sc.children.filter((c) => c.name === 'props').forEach((gr) => gr.children.forEach((c) => consider(c, 0)));
    const overl = [];
    for (let i = 0; i < units.length; i++) for (let j = i + 1; j < units.length; j++) {
      const a = units[i].b, b = units[j].b;
      const d = [0, 1, 2].map((k) => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]));
      if (d.every((x) => x > 0.05)) overl.push(`${units[i].id} x ${units[j].id} depth ${d.map((x) => x.toFixed(2)).join('/')} at ${((a.min[0] + a.max[0]) / 2).toFixed(1)},${((a.min[2] + a.max[2]) / 2).toFixed(1)}`);
    }
    const floating = [];
    for (const u of units) {
      const y = u.b.min[1];
      const floor = gm.world.groundAt((u.b.min[0] + u.b.max[0]) / 2, (u.b.min[2] + u.b.max[2]) / 2, y + 0.2);
      if (y - floor < 0.06) continue;
      // wall / ceiling mounted things are fine: thin or touching a zone wall
      const z = gm.world.zoneOf({ x: (u.b.min[0] + u.b.max[0]) / 2, y: floor, z: (u.b.min[2] + u.b.max[2]) / 2 });
      const nearWall = u.b.min[0] - z.x0 < 0.3 || z.x1 - u.b.max[0] < 0.3 || u.b.min[2] - z.z0 < 0.3 || z.z1 - u.b.max[2] < 0.3;
      if (nearWall || Math.min(...u.size) < 0.1 || u.b.max[1] > z.y0 + z.h - 0.3) continue;
      // something solid right under it? (downward rays at 5 points, any other mesh, then the colliders' tops)
      const rc = gm.interaction.raycaster;
      const own = new Set(); u.b.obj.traverse((m) => own.add(m));
      let hit = false;
      for (const [fx, fz] of [[0.5, 0.5], [0.03, 0.03], [0.97, 0.03], [0.03, 0.97], [0.97, 0.97]]) {
        const x = u.b.min[0] + (u.b.max[0] - u.b.min[0]) * fx, zz = u.b.min[2] + (u.b.max[2] - u.b.min[2]) * fz;
        rc.ray.origin.set(x, y + 0.3, zz); rc.ray.direction.set(0, -1, 0); rc.near = 0; rc.far = 0.42;
        if (rc.intersectObject(sc, true).some((h) => !own.has(h.object) && h.object.visible && !(h.object.material && h.object.material.visible === false))) { hit = true; break; }
      }
      const cx = (u.b.min[0] + u.b.max[0]) / 2, cz = (u.b.min[2] + u.b.max[2]) / 2;
      if (!hit) hit = [...gm.world.colliders, ...gm.world.storyColliders].some((c) => c.maxY !== undefined && Math.abs(c.maxY - y) < 0.12 && cx > c.minX && cx < c.maxX && cz > c.minZ && cz < c.maxZ);
      const under = hit || units.some((o) => o !== u && o.b.max[1] > y - 0.08 && o.b.min[1] < y - 0.01 && o.b.min[0] < u.b.max[0] && o.b.max[0] > u.b.min[0] && o.b.min[2] < u.b.max[2] && o.b.max[2] > u.b.min[2]);
      if (!under) floating.push(`${u.id} size ${u.size.map((x) => x.toFixed(2)).join('x')} bottom ${y.toFixed(2)} floor ${floor.toFixed(2)} at ${((u.b.min[0] + u.b.max[0]) / 2).toFixed(1)},${((u.b.min[2] + u.b.max[2]) / 2).toFixed(1)}`);
    }
    // solid props (colliders with a height) overlapping each other by > 5 cm
    const cols = [...gm.world.colliders, ...gm.world.storyColliders].filter((c) => c.maxY !== undefined && c.maxX - c.minX < 8 && c.maxZ - c.minZ < 8);
    for (let i = 0; i < cols.length; i++) for (let j = i + 1; j < cols.length; j++) {
      const a = cols[i], b = cols[j];
      const dx = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX), dz = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ);
      if (dx > 0.05 && dz > 0.05) overl.push(`collider ${i} x ${j} depth ${dx.toFixed(2)}/${dz.toFixed(2)} at ${((a.minX + a.maxX) / 2).toFixed(1)},${((a.minZ + a.maxZ) / 2).toFixed(1)} / ${((b.minX + b.maxX) / 2).toFixed(1)},${((b.minZ + b.maxZ) / 2).toFixed(1)}`);
    }
    return { units: units.length, overl, floating };
  });
  console.log(`LINT units ${out.units}  overlaps ${out.overl.length}  floating ${out.floating.length}`);
  out.overl.forEach((l) => console.log('  OVERLAP ' + l));
  out.floating.forEach((l) => console.log('  FLOATING ' + l));
};
