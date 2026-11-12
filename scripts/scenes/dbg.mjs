export default async ({ g, ev, page }) => {
  await g('start', 'normal');
  await g('skipWake');
  await g('step', 0.2);
  await g('toFacility');
  await page.waitForTimeout(1400);
  await g('step', 0.5);
  await g('powerUp');
  await g('step', 4);
  const look = async (x, z, tx, ty, tz) => {
    const yaw = Math.atan2(-(tx - x), -(tz - z));
    const pitch = Math.atan2(ty - 1.72, Math.hypot(tx - x, tz - z));
    await g('pose', x, z, yaw, pitch);
    await g('step', 0.3);
  };
  const info = () => ev(() => { const gm = window.__game.game; const f = gm.interaction.focus; const fa = gm.facility; return JSON.stringify({ prompt: gm.assembly.prompt.text, focus: f && (f.interactable ? f.interactable.label() : f.uid), carts: fa.carts.map((c) => [c.room.id, c.mode, c.load, +c.cart.x.toFixed(1)]), door: gm.world.rooms.doors.warehouse.open }); });
  await look(-38, -20.5, -37, 2.5, -17.6);
  console.log('aim', await info());
  console.log(await ev(() => {
    const gm = window.__game.game;
    const ia = gm.interaction;
    const t = [...ia.objectTargets, ...ia.partTargets()];
    const rc = new ia.raycaster.constructor();
    rc.set(ia.ray.origin, ia.ray.direction);
    const hits = rc.intersectObjects(t, false).slice(0, 4).map((h) => [h.object.userData.uid || (h.object.userData.interactable ? 'I' : '?'), +h.distance.toFixed(2)]);
    const tank = Object.entries(window.__game.store.state.loose).find(([u]) => window.__game.store.state.items[u].defId === 'tank-kero-l');
    const v = gm.views.get(tank[0]);
    return JSON.stringify({ pos: gm.player.position, hits, nT: t.length, tank: tank[1], vis: v.group.visible, unp: gm.views.unpickable.has(tank[0]), gpos: v.group.position });
  }));
  await g('press', 'interact'); await g('step', 1.5);
  console.log('loaded', await info());
  await look(-44.1, -25, -44.2, 0.9, -26.2);
  console.log('console', await info());
  await g('press', 'interact'); await g('step', 12);
  console.log('sent', await info());
  console.log(await ev(() => JSON.stringify(Object.entries(window.__game.store.state.loose).filter(([u, l]) => l.x > -26 && l.x < -15).map(([u, l]) => [window.__game.store.state.items[u].defId, l.x.toFixed(1), l.z.toFixed(1)]))));
};
