// Launch cutscene + the walk: rollout shots, road with arrows, elevator UP, access arm, hatch handle, seat handle.
export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  for (let i = 0; i < 40 && (await g('loading')); i++) await page.waitForTimeout(250);
  await ev(() => { window.__game.game.input.locked = true; });
  await g('sample', 'crew');
  console.log('launch', await g('launch', false));
  const st = () => ev(() => { const f = window.__game.flight(); const b = f.boarding; return { state: f.state, t: +f.t.toFixed(1), floods: f.fs.site.floods.map((l) => Math.round(l.intensity)), walk: b ? { level: b.level, x: +b.pos.x.toFixed(1), y: +b.pos.y.toFixed(1), z: +b.pos.z.toFixed(1) } : null, calls: window.__game.game.render.renderer.info.render.calls }; });
  for (const t of [2, 5, 5, 4.5, 5]) { await g('step', t); console.log('cutscene', JSON.stringify(await st())); }
  await g('step', 4.5);
  console.log('after cutscene', JSON.stringify(await st()));
  const hold = (a, on) => ev(([a, on]) => window.__game.game.input.simulateHold(a, on), [a, on]);
  const press = (a) => ev((a) => window.__game.game.input.pressed.add(a), a);
  await g('step', 1.5);
  await page.waitForTimeout(500);
  await shot('W1-walk-start');
  await hold('forward', true);
  await g('step', 6);
  await hold('forward', false);
  console.log('walked 6 s', JSON.stringify(await st()));
  await ev(() => window.__game.flight().boarding.debug('lift'));
  await g('step', 0.2);
  await press('interact');
  await g('step', 1);
  console.log('riding', JSON.stringify(await st()));
  await g('step', 10);
  console.log('top', JSON.stringify(await st()));
  await ev(() => window.__game.flight().boarding.debug('hatch'));
  await g('step', 0.2);
  await press('interact');
  await g('step', 0.3);
  await press('interact');
  await g('step', 0.3);
  await page.waitForTimeout(900);
  await g('step', 0.5);
  console.log('seated', JSON.stringify(await ev(() => { const f = window.__game.flight(); return { state: f.state, cockpit: f.cockpitActive }; })));
};
