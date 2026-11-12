export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  await g('skipWake'); await g('step', 0.2);
  await g('toFacility'); await page.waitForTimeout(1400); await g('step', 0.3);
  await g('storyReady'); await g('storySample', 'F'); await g('step', 0.5);
  await g('launch', true); await page.waitForTimeout(400); await g('step', 0.5);
  await g('flightLiftoff');
  await g('flightOrbit', 400000);
  await g('step', 0.5);
  await shot('d1-orbit-cockpit');
  await ev(() => window.__game.flight().startEnding());
  await g('step', 0.5);
  await page.waitForTimeout(600);
  console.log(await ev(() => { const f = window.__game.flight(); const c = f.fs.camera; return JSON.stringify({ pos: c.position, near: c.near, far: c.far, fov: c.fov, q: c.quaternion, view: f.view, state: f.state, cin: f.cinematic, r: f.fs.frame.r }); }));
  await shot('d2-ending');
};
