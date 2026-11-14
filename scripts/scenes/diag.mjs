export default async ({ g, ev, page }) => {
  await g('start', 'normal'); await g('skipWake'); await g('step', 0.2); await g('toFacility'); await page.waitForTimeout(4200);
  const names = () => ev(() => window.__game.game.render.renderer.info.programs.map((p) => p.name + ':' + p.cacheKey.length + ':' + p.cacheKey.slice(0, 60)));
  await g('pose', 0, 20, 3.1, 0, 0); await g('step', 0.3);
  const a = await names();
  for (const [x, z, y] of [[46.6, 61.2, 0], [49.5, 30, 0], [39, 4, 0], [34.5, -24, 3.3]]) { await g('pose', x, z, 1, 0, y); await g('step', 0.3); }
  const b = await names();
  console.log('NEW:', b.filter((n) => !a.includes(n)).join('\n'));
  await g('pose', 49.5, 30, 3.14, 0, 0); await g('step', 0.3);
  const calls = async () => { await g('step', 0.1); return (await g('fps')).calls; };
  console.log('all', await calls());
  await ev(() => { window.__game.game.render.renderer.shadowMap.autoUpdate = false; }); console.log('no shadow pass', await calls());
  await ev(() => { const gm = window.__game.game; gm.render.renderer.info.reset(); gm.render.renderer.render(gm.render.scene, gm.render.camera); }); console.log('raw main pass', await ev(() => window.__game.game.render.renderer.info.render.calls));
};
