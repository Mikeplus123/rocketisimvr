// Phase 3: dark facility, power room, breaker panel, scavenging.
export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  await g('skipWake');
  await g('step', 0.2);
  await g('toFacility');
  await page.waitForTimeout(1400);
  await g('step', 0.5);
  await g('flashlightOn', true);
  const look = async (x, z, tx, ty, tz, y = 0) => {
    const yaw = Math.atan2(-(tx - x), -(tz - z));
    const pitch = Math.atan2(ty - 1.72 - y, Math.hypot(tx - x, tz - z));
    await g('pose', x, z, yaw, pitch, y);
    await g('step', 0.3);
  };
  await look(1.5, 33, 0, 8, -14);
  await shot('p01-dark-vab');
  // power room: start the generator
  await look(34.5, 25.5, 38.8, 1.2, 27.1);
  await shot('p02-generator');
  await look(36.2, 24.6, 38.6, 1.1, 27.0);
  await g('press', 'interact'); await g('step', 3.2);
  const f = () => ev(() => { const p = window.__game.facility().power; return { run: p.running, fuel: +p.fuel.toFixed(2), load: p.loadKW(), trip: p.tripped, bat: +p.battery.toFixed(3) }; });
  console.log('after start', JSON.stringify(await f()));
  // breaker panel: VAB lights is lever index 3
  await look(38.6, 23.6, 41.8, 1.8, 24.4);
  await shot('p03-breaker-panel');
  const leverZ = (i) => 24.5 - (6 * 0.42) / 2 - 0.3 + i * 0.42;
  for (const i of [3, 0, 2]) {
    await look(40.2, leverZ(i), 41.5, 1.48, leverZ(i));
    await g('press', 'interact'); await g('step', 0.2);
  }
  console.log('after levers', JSON.stringify(await f()));
  await g('step', 2);
  await look(1.5, 33, 0, 8, -14);
  await g('step', 1.0);
  await shot('p04-vab-lit');
  // overload: switch everything on
  await ev(() => { const p = window.__game.facility().power; for (const k of Object.keys(p.switches)) p.switches[k] = true; });
  await g('step', 0.3);
  console.log('overload', JSON.stringify(await f()));
  await shot('p05-overload-dark');
  // warehouse with power
  await ev(() => { const p = window.__game.facility().power; for (const k of Object.keys(p.switches)) p.switches[k] = false; p.switches.warehouse = true; p.switches.vabLights = true; p.reset(); });
  console.log('reset', JSON.stringify(await f()));
  await g('step', 9);
  await look(-26, -21, -40, 2, -26);
  await shot('p06-warehouse');
  await look(-38, -20.5, -37, 2.5, -17.6);
  await g('step', 0.3);
  await g('press', 'interact'); await g('step', 1.5);
  const cartBefore = await ev(() => Object.keys(window.__game.store.state.loose).length);
  await look(-42.4 - 2.2 + 0.5, -26.2 + 1.2, -44.2, 0.9, -26.2);
  await g('press', 'interact'); await g('step', 12);
  console.log('carts', await ev(() => JSON.stringify(window.__game.facility().carts.map((c) => [c.room.id, c.mode, c.load]))));
  await look(-15, -20, -22, 1, -24);
  await shot('p07-cart-delivered');
  // fuel can: carry it to the generator
  await look(32.6, 19.2, 31.4, 0.25, 17.4);
  await g('press', 'interact'); await g('step', 0.3);
  console.log('hands', await ev(() => window.__game.facility().hands));
  await look(36.2, 24.6, 38.6, 1.1, 27.0);
  await shot('p08-carry-can');
  const fuel0 = await ev(() => window.__game.facility().power.fuel);
  await g('press', 'interact'); await g('step', 0.3);
  console.log('fuel', fuel0.toFixed(1), '->', (await ev(() => window.__game.facility().power.fuel)).toFixed(1));
  // storm surge trips the breakers
  await g('surge', true); await g('step', 0.5);
  console.log('surge', JSON.stringify(await f()));
  await look(1.5, 33, 0, 8, -14);
  await shot('p09-surge-dark');
  console.log('audit', JSON.stringify(await g('audit')).slice(0, 300));
  console.log(JSON.stringify(await g('fps')));
};
