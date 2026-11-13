// Hero models in game (phase 3). ONLY=letters picks shots: w workbench, s workstation, i install, k keycard, o overlaps
export default async ({ g, ev, shot, page }) => {
  const only = process.env.ONLY ?? 'wsiko';
  const look = async (x, z, tx, ty, tz, y = 0) => {
    const yaw = Math.atan2(-(tx - x), -(tz - z));
    const pitch = Math.atan2(ty - 1.72 - y, Math.hypot(tx - x, tz - z));
    await g('pose', x, z, yaw, pitch, y);
    await g('step', 0.6);
  };
  await g('start', 'normal');
  await g('skipWake');
  await g('step', 0.2);
  if (only.includes('k')) {
    for (const f of ['flashlight', 'radio']) await g('storyFlag', f);
    await page.waitForTimeout(3200);
    await g('flashlightOn', true);
    await ev(() => window.__game.carSeat());
    await g('step', 0.2);
    const a = await ev(() => {
      const f = window.__game.field();
      const c = window.__game.game.render.camera.position;
      f.cardObj.updateWorldMatrix(true, false);
      const m = f.cardObj.matrixWorld.elements;
      return { p: [m[12], m[13], m[14]], e: [c.x, c.y, c.z] };
    });
    const yaw = Math.atan2(-(a.p[0] - a.e[0]), -(a.p[2] - a.e[2]));
    const pitch = Math.atan2(a.p[1] - a.e[1], Math.hypot(a.p[0] - a.e[0], a.p[2] - a.e[2]));
    await ev(([y, p]) => { const pl = window.__game.game.player; pl.targetYaw = pl.yaw = y; pl.targetPitch = pl.pitch = p; }, [yaw, pitch]);
    await g('step', 1.0);
    await shot('H5-keycard');
    await ev(() => window.__game.carSeat(false));
  }
  await g('toFacility');
  await page.waitForTimeout(4200);
  await g('step', 0.5);
  const power = (ids) => ev((list) => {
    const f = window.__game.facility();
    f.debugPowerUp();
    for (const k of Object.keys(f.power.switches)) f.power.switches[k] = list.includes(k);
  }, ids);
  await power(['vabLights', 'workbench']);
  await g('step', 6);
  if (only.includes('o')) {
    const ov = await ev(() => {
      const w = window.__game.game.world;
      const all = [...w.colliders, ...w.storyColliders].filter((c) => c.minX > -30 && c.maxX < 30);
      const out = [];
      const f = (c) => '[' + c.minX.toFixed(1) + '..' + c.maxX.toFixed(1) + ' , ' + c.minZ.toFixed(1) + '..' + c.maxZ.toFixed(1) + ']';
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
        const p = all[i];
        const q = all[j];
        const ox = Math.min(p.maxX, q.maxX) - Math.max(p.minX, q.minX);
        const oz = Math.min(p.maxZ, q.maxZ) - Math.max(p.minZ, q.minZ);
        if (ox > 0.05 && oz > 0.05) out.push(f(p) + ' x ' + f(q));
      }
      return out;
    });
    console.log('OVERLAPS ' + ov.length);
    for (const o of ov) console.log('  ' + o);
  }
  if (only.includes('w')) { await look(-26.0, 4.9, -29.3, 1.15, 1.8); await shot('H1-workbench'); }
  if (only.includes('s')) { await look(23.2, 15.0, 27.8, 1.3, 12.3); await shot('H2-workstation-empty'); }
  if (only.includes('i')) {
    await ev(() => { window.__game.story().installed = ['seat', 'switches', 'camera']; window.__game.facility().sync(); });
    await power(['vabLights']);
    await g('step', 5);
    await ev(() => window.__game.game.inventory.add('mod:wheel'));
    await look(23.7, 13.6, 27.8, 1.3, 12.3);
    await g('step', 0.8);
    await shot('H3-workstation-module-in-hand');
    await g('press', 'interact');
    await g('step', 0.75);
    await shot('H4-install-animation');
    await g('step', 4);
    console.log('installed', JSON.stringify(await ev(() => window.__game.story().installed)));
  }
};
