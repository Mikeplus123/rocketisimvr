// Gate -> checkpoint -> staff entrance -> vestibule hand-over into the facility (phase 5), on foot, no teleport.
export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  await g('skipWake');
  for (const f of ['flashlight', 'radio', 'keycard', 'readerTried', 'gateOpen', 'lightsOut', 'satFallen', 'transformer']) await g('storyFlag', f);
  await ev(() => { const gm = window.__game; gm.field().sync(gm.story()); gm.field().opening.begin(gm.story(), false); });
  await page.waitForTimeout(500);
  await g('flashlightOn', true);
  const pos = () => ev(() => { const p = window.__game.game.player.position; return [+p.x.toFixed(2), +p.z.toFixed(2), window.__game.story().location]; });
  const walk = async (tx, tz, max = 200) => {
    for (let i = 0; i < max; i++) {
      const p = await pos();
      if (p[2] !== 'field') return p;
      if (Math.hypot(tx - p[0], tz - p[1]) < 0.3) return p;
      await ev(([x, z]) => { const pl = window.__game.game.player; pl.targetYaw = pl.yaw = Math.atan2(-(x - pl.position.x), -(z - pl.position.z)); pl.targetPitch = pl.pitch = -0.05; }, [tx, tz]);
      await g('holdKey', 'forward', true);
      await g('step', 0.2);
    }
    return pos();
  };
  await g('pose', -2, -146, 0, 0);
  console.log('through the gate', JSON.stringify(await walk(-2, -153)));
  console.log('past the barriers', JSON.stringify(await walk(3.6, -165)));
  console.log('apron', JSON.stringify(await walk(0, -184)));
  await g('holdKey', 'forward', false);
  await g('pose', 0, -183.5, 0, 0.02);
  await g('step', 0.5);
  await shot('E1-staff-entrance');
  console.log('at the door', JSON.stringify(await walk(0, -188.6)));
  await g('holdKey', 'forward', false);
  await g('step', 0.1);
  await g('press', 'interact');
  await g('step', 1.0);
  const before = await ev(() => { const c = window.__game.game.render.camera; return { y: +c.rotation.y.toFixed(3) }; });
  const r = await walk(0, -192.2, 60);
  await g('holdKey', 'forward', false);
  await g('step', 1.5);
  const after = await pos();
  console.log('walked in', JSON.stringify(r), '-> now', JSON.stringify(after), 'zone', await ev(() => window.__game.game.world.zoneOf(window.__game.game.player.position).id), 'yaw kept', before.y, await ev(() => +window.__game.game.render.camera.rotation.y.toFixed(3)));
  await shot('E2-vestibule-inside');
};
