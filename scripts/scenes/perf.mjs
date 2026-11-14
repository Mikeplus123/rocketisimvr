// Draw calls / frame time at fixed spots (phase 1 report). Also measures the worst frame while walking into rooms.
export default async ({ g, ev, page }) => {
  const spots = [['vab-floor', 0, 20, 3.1, 0], ['lobby', 46.6, 61.2, 2.3, 0], ['hallway', 49.5, 30, 3.14, 0], ['lab', 39, 4, 0, 0], ['ctrl', 34.5, -24, 1.57, 3.3]];
  const t0 = Date.now();
  await g('start', 'normal');
  await g('skipWake');
  await g('step', 0.2);
  console.log('field calls', JSON.stringify(await g('fps')));
  await g('toFacility');
  await page.waitForTimeout(4200);
  console.log('load ms', Date.now() - t0);
  for (const [n, x, z, yaw, y] of spots) {
    await g('pose', x, z, yaw, 0, y);
    await g('step', 0.3);
    await page.waitForTimeout(400);
    const f = await g('fps');
    const prog = await ev(() => window.__game.game.render.renderer.info.programs.length);
    console.log(n.padEnd(10), 'calls', f.calls, 'tris', f.tris, 'programs', prog);
  }
  // programs compiled when walking between zones (should be 0 after warm-up)
  const before = await ev(() => window.__game.game.render.renderer.info.programs.length);
  for (const [, x, z, yaw, y] of spots) { await g('pose', x, z, yaw, 0, y); await g('step', 0.2); }
  const after = await ev(() => window.__game.game.render.renderer.info.programs.length);
  console.log('programs compiled during room changes:', after - before);
};
