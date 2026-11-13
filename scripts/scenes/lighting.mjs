// Lighting verification (playtest-fix phase 1). GPU=1 node scripts/shot.mjs scripts/scenes/lighting.mjs
//  L1 dark room + flashlight   L2 wall between the player and a lit room
//  L3 car interior + flashlight   L4 Propulsion Lab with power
export default async ({ g, ev, shot, page }) => {
  const only = process.env.ONLY ?? '';
  const want = (n) => !only || only.includes(n);
  const look = async (x, z, tx, ty, tz, y = 0) => {
    const yaw = Math.atan2(-(tx - x), -(tz - z));
    const pitch = Math.atan2(ty - 1.72 - y, Math.hypot(tx - x, tz - z));
    await g('pose', x, z, yaw, pitch, y);
    await g('step', 0.6);
  };
  await g('start', 'normal');
  await g('skipWake');
  await g('step', 0.2);
  if (want('3')) {
    await g('storyFlag', 'flashlight');
    await g('flashlightOn', true);
    await ev(() => window.__game.carSeat && window.__game.carSeat());
    await page.waitForTimeout(3200);
    await g('step', 0.8);
    await shot('L3-car-interior');
    await ev(() => window.__game.carSeat && window.__game.carSeat(false));
    await look(9.5, 3.5, 5.1, 0.8, 8.2);
    await shot('L3b-car-outside');
    await g('flashlightOn', false);
    await look(2, 30, 0, 1.0, 0);
    await shot('L0-road-moonlight');
  }
  await g('toFacility');
  await page.waitForTimeout(4200);
  await g('step', 0.5);
  await g('flashlightOn', true);
  if (want('1')) {
    await look(31.5, 9.3, 46, 2.5, 3);
    await shot('L1-dark-lab-flashlight');
    await look(47, -9.5, 32, 3, 6);
    await shot('L1c-dark-lab-wide');
    await look(8, 30, -6, 6, -14);
    await shot('L1b-dark-vab-flashlight');
  }
  const power = (ids) => ev((list) => {
    const f = window.__game.facility();
    f.debugPowerUp();
    const p = f.power;
    for (const k of Object.keys(p.switches)) p.switches[k] = list.includes(k);
  }, ids);
  if (want('2')) {
    await power(['lab']);
    await g('step', 6);
    await g('flashlightOn', false);
    await look(20, 13, 30, 3.5, 3);
    await shot('L2-wall-lit-lab-from-dark-vab');
    // inside the dark power-room side: generator room is lit, the lab is behind its wall
    await look(26, -14, 30, 3, -6);
    await shot('L2b-wall-no-door');
    await g('flashlightOn', true);
  }
  if (want('4')) {
    await power(['lab']);
    await g('step', 6);
    await g('flashlightOn', false);
    await look(31.5, 9, 44, 2.2, -4);
    await shot('L4-lab-powered');
    await look(46, 9, 33, 2, -8);
    await shot('L4b-lab-powered-back');
  }
  console.log(JSON.stringify(await g('fps')));
};
