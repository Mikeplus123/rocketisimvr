// Phase 4: crane booth, hook camera, lifting parts onto the mount.
export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  await g('skipWake');
  await g('step', 0.2);
  await g('toFacility');
  await page.waitForTimeout(1400);
  await g('step', 0.3);
  await g('powerUp');
  await ev(() => { const p = window.__game.facility().power; p.switches.crane = true; p.switches.warehouse = false; p.switches.bunker = false; });
  // two heavy parts on the floor of the VAB
  const ids = await ev(() => { const l = window.__game.game.life; return [l.spawnLoose('engine-hammer', 6, 0, -22), l.spawnLoose('tank-kero-m', 10, 0, -20)]; });
  await g('step', 2);
  const look = async (x, z, tx, ty, tz) => {
    const yaw = Math.atan2(-(tx - x), -(tz - z));
    const pitch = Math.atan2(ty - 1.72, Math.hypot(tx - x, tz - z));
    await g('pose', x, z, yaw, pitch);
    await g('step', 0.3);
  };
  await look(8.2, 3.5, 7.6, 1.0, -3.2);
  await shot('c01-booth');
  await g('craneSit');
  await g('step', 0.5);
  const st = () => ev(() => JSON.stringify(window.__game.crane().hookState));
  // grab the engine: hook above its top (engine-hammer 2.6 m tall)
  await g('craneTo', 6, -22, 2.6 + 0.35 + 0.3);
  await g('step', 0.5);
  await g('press', 'stage'); await g('step', 0.3);
  console.log('grabbed', await st());
  // swing test: fly toward the mount with the stick
  await g('craneTo', 6, -22, 14);
  await g('holdKey', 'left', true); await g('step', 1.5); await g('holdKey', 'left', false); await g('step', 0.4);
  console.log('after move', await st());
  await shot('c02-booth-seated');
  // over the mount, just above it
  await g('craneTo', 0, -14, 1.1 + 2.6 + 0.35 + 0.25);
  await g('step', 0.5);
  console.log('over mount', await st());
  await shot('c03-ghost-mount');
  await g('press', 'stage'); await g('step', 1);
  console.log('after release', await st(), 'rocket', await ev(() => Object.keys(window.__game.store.state.rocket.nodes).length));
  // the tank on top of the engine
  await g('craneTo', 10, -20, 5 + 0.35 + 0.3);
  await g('step', 0.4);
  await g('press', 'stage'); await g('step', 0.3);
  await g('craneTo', 0, -14, 1.1 + 2.6 + 5 + 0.35 + 0.3);
  await g('step', 0.5);
  console.log('tank over engine', await st());
  await g('press', 'stage'); await g('step', 1);
  console.log('rocket parts', await ev(() => Object.keys(window.__game.store.state.rocket.nodes).length), JSON.stringify(await g('audit')).slice(0, 200));
  await g('craneTo', 4, -8, 24);
  await g('step', 1.2);
  await shot('c04-hookcam');
  await g('press', 'close'); await g('step', 0.3);
  await look(6, 2, 0, 6, -14);
  await shot('c05-stack');
  console.log(JSON.stringify(await g('fps')));
};
