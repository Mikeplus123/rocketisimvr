// Story launch: rollout cutscene, boarding (elevator + access arm), checklist, ignition, lift-off.
// One screenshot: the pad from outside a few seconds after the clamps let go.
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
  console.log('launch', await g('launch', false));
  await page.waitForTimeout(300);
  const st = () => ev(() => {
    const f = window.__game.flight();
    const c = f.fs.camera.position;
    const s = f.sim;
    return JSON.stringify({ state: f.state, cam: [c.x, c.y, c.z].map((v) => Math.round(v)), mob: Math.round(f.fs.site.mobile.position.x), len: Math.round(f.fs.rocketLength), crewY: Math.round(f.fs.site.crewY), alt: Math.round(s.alt), phase: s.phase });
  });
  for (const t of [1, 3, 3, 3.7]) {
    await g('step', t);
    console.log('rollout', await st());
  }
  await ev(() => window.__game.flight().boarding.debug('lift'));
  await g('step', 10);
  console.log('lift', await st(), await ev(() => window.__game.flight().boarding.level));
  await ev(() => window.__game.flight().boarding.debug('hatch'));
  await g('step', 0.2);
  await g('press', 'interact');
  await g('step', 0.1);
  await page.waitForTimeout(900);
  await g('step', 0.5);
  console.log('boarded', await st());
  for (const k of ['sw1', 'sw2', 'sw3']) { await g('press', k); await g('step', 0.3); }
  await g('step', 3.2);
  await g('press', 'sw4'); await g('step', 0.2);
  await g('press', 'throttleFull'); await g('step', 0.2);
  await g('step', 6.9);
  await g('press', 'sw5');
  await g('step', 3.5);
  console.log('ignition', await st());
  await g('flightShot', [44, 3, 50], [2, 17, 0], 62);
  await g('step', 1.1);
  console.log('liftoff', await st());
  await shot('l01-liftoff');
  console.log(JSON.stringify(await g('fps')));
};
