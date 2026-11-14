// Entry wing (phase 5): walk check through every door + the control room reveal. ONLY=letters: r reveal, l lobby, h hallway, w walk test
export default async ({ g, ev, shot, page }) => {
  const only = process.env.ONLY ?? 'rlhw';
  const look = async (x, z, tx, ty, tz, y = 0) => {
    const yaw = Math.atan2(-(tx - x), -(tz - z));
    const pitch = Math.atan2(ty - 1.72 - y, Math.hypot(tx - x, tz - z));
    await g('pose', x, z, yaw, pitch, y);
    await g('step', 0.6);
  };
  await g('start', 'normal');
  await g('skipWake');
  await g('step', 0.2);
  await g('toFacility');
  await page.waitForTimeout(4200);
  await g('step', 0.5);
  await g('flashlightOn', true);
  const pos = () => ev(() => { const p = window.__game.game.player.position; return [+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)]; });
  console.log('arrival', JSON.stringify(await pos()), 'zone', await ev(() => window.__game.game.world.zoneOf(window.__game.game.player.position).id));
  if (only.includes('w')) {
    // walk the whole route by steering towards waypoints; doors are opened with E when in front of them
    const route = [[46.5, 62.9], [46.5, 60], [46.8, 53.2], [46.8, 49], [44.9, 49], [44.9, 47.5], [43, 47.5], [43, 44], [44.6, 40], [44.6, 38.5], [46, 38.5], [46, 36.6], [45.15, 36.3], [45.15, 28.7], [45.5, 28.4], [45.5, 26.8], [46.6, 26.2], [46.6, 22], [49.5, 22], [49.5, -31.8], [47, -31.8], [41.4, -31.8], [39.4, -31.8], [37.6, -30.6], [37.6, -16.3], [31, -16.3], [28.6, -16.3], [27.8, -15], [27.8, -9.5], [20, -6]];
    let stuck = null;
    for (const [tx, tz] of route) {
      let ok = false;
      for (let i = 0; i < 260; i++) {
        const p = await pos();
        const d = Math.hypot(tx - p[0], tz - p[2]);
        if (d < 0.35) { ok = true; break; }
        await ev(([x, z]) => { const pl = window.__game.game.player; const yaw = Math.atan2(-(x - pl.position.x), -(z - pl.position.z)); pl.targetYaw = pl.yaw = yaw; pl.targetPitch = pl.pitch = -0.1; }, [tx, tz]);
        await g('holdKey', 'forward', true);
        await g('step', 0.2);
        // a door in the way? press E on whatever is in focus
        if (i % 3 === 2) { await g('holdKey', 'forward', false); await g('step', 0.05); await ev(() => { const gm = window.__game.game; const f = gm.interaction.focus?.interactable; if (f && f.label().includes('Open')) f.onInteract(); }); }
      }
      await g('holdKey', 'forward', false);
      const p = await pos();
      if (!ok) { stuck = { target: [tx, tz], at: p }; break; }
      console.log('  reached', tx, tz, 'y', p[1], 'zone', await ev(() => window.__game.game.world.zoneOf(window.__game.game.player.position).id));
    }
    console.log(stuck ? 'STUCK ' + JSON.stringify(stuck) : 'ROUTE OK: vestibule -> VAB floor on foot');
  }
  if (only.includes('l')) { await look(46.6, 61.2, 40, 1.4, 55); await shot('W1-lobby'); }
  if (only.includes('h')) { await look(49.5, 30, 49.5, 1.3, 0); await shot('W2-service-hallway'); }
  if (only.includes('r')) {
    await g('flashlightOn', false);
    await look(34.5, -24, 0, 9 - 3.3, -14, 3.3);
    await g('step', 6.5);
    await shot('W3-control-room-reveal');
    console.log('zone', await ev(() => window.__game.game.world.zoneOf(window.__game.game.player.position).id), JSON.stringify(await pos()));
  }
  console.log(JSON.stringify(await g('fps')));
};
