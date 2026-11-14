// Cockpit: sit in the capsule on the pad, flip the five switches, open the guard, ignite, lift off.
export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  for (let i = 0; i < 40 && (await g('loading')); i++) await page.waitForTimeout(250);
  await ev(() => { window.__game.game.input.locked = true; });
  await ev(() => window.__game.game.crewSample());
  await g('sample', 'crew');
  console.log('launch', await g('launch', true));
  await g('step', 0.5);
  const st = () => ev(() => { const f = window.__game.flight(); const d = f.cockpit; return { state: f.state, sw: d.sw.join(''), go: d.countdownGo, ign: d.ignited, phase: f.sim.phase, alt: Math.round(f.sim.alt), thr: +f.sim.input.throttle.toFixed(2), calls: window.__game.game.render.renderer.info.render.calls, tris: window.__game.game.render.renderer.info.render.triangles }; });
  console.log('seated', JSON.stringify(await st()));
  const press = (a) => ev((a) => window.__game.game.input.pressed.add(a), a);
  for (const k of ['sw1', 'sw2', 'sw3']) { await press(k); await g('step', 0.1); }
  await ev(() => { const d = window.__game.flight().cockpit; d.pitch = -0.42; d.yaw = 0; });
  await g('step', 0.5);
  await page.waitForTimeout(500);
  await shot('D1-cockpit');
  for (const k of ['sw4', 'sw5']) { await press(k); await g('step', 0.1); }
  await press('stage');
  await g('step', 0.1);
  console.log('ignite without guard', JSON.stringify(await st()));
  await press('cover');
  await g('step', 0.3);
  await g('step', 8);
  await press('stage');
  await g('step', 0.2);
  console.log('ignited', JSON.stringify(await st()));
  await g('step', 6);
  console.log('after 6 s', JSON.stringify(await st()));
};
