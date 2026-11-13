// Cockpit at lift-off: rebuilt cabin, three displays, all camera feeds (quad view).
export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  await g('skipWake');
  await g('step', 0.2);
  await g('toFacility');
  await page.waitForTimeout(1400);
  await g('step', 0.3);
  await g('storyReady');
  await g('storySample', process.env.DESIGN || 'C');
  await g('step', 0.5);
  console.log('launch', await g('launch', true));
  await page.waitForTimeout(500);
  await g('step', 1);
  for (const k of ['sw1', 'sw2', 'sw3']) { await g('press', k); await g('step', 0.3); }
  await g('step', 3.2);
  await g('press', 'sw4'); await g('step', 0.2);
  await g('press', 'throttleFull'); await g('step', 0.2);
  await g('step', 6.9);
  await g('press', 'sw5');
  await g('step', 3.5);
  await ev(() => { window.__game.cockpit().feeds.quad = true; });
  await g('cockpitSet', 'glitchT', 60);
  await g('cockpitSet', 'pitch', -0.3);
  await g('step', 2.0);
  console.log('cockpit', await ev(() => {
    const f = window.__game.flight();
    const c = f.cockpit;
    return JSON.stringify({ state: f.state, alt: Math.round(f.sim.alt), frames: c.feeds.frames, signal: c.feeds.signal, visible: c.feeds.visible(), screens: c.main && c.monitors && !c.breaker });
  }));
  await shot('c01-cockpit-liftoff');
  console.log(JSON.stringify(await g('fps')));
};
