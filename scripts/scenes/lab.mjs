// Mission Lab: build through the hand path (grab -> ghost -> release), pedestal press, lock, undo, budget, launch.
export default async ({ g, ev, shot, page }) => {
  await g('start', 'hard');
  for (let i = 0; i < 40 && (await g('loading')); i++) await page.waitForTimeout(250);
  await ev(() => { window.__game.game.input.locked = true; });
  await g('step', 0.3);
  const look = (x, z, tx, ty, tz) => g('pose', x, z, Math.atan2(-(tx - x), -(tz - z)), Math.atan2(ty - 1.72, Math.hypot(tx - x, tz - z)));
  const press = (a) => ev((a) => window.__game.game.input.pressed.add(a), a);
  const parts = () => ev(() => Object.keys(window.__game.lab().tree().nodes).length);
  for (const [i, id] of ['capsule', 'tank-kero-m', 'engine-hammer'].entries()) {
    await ev((id) => window.__game.lab().holdById(id, window.__game.hand()), id);
    await look(0, 2.2, 0, [0.95, 0.99, 0.975][i], 0.4);
    await g('step', 0.2);
    console.log('  prompt:', await ev(() => window.__game.lab().promptText));
    await press('interact');
    await g('step', 0.05);
    console.log('placed', id, '-> parts', await parts());
  }
  console.log('hard issues', JSON.stringify(await ev(() => window.__game.lab().hardIssues())));
  // pedestal: look at the first button and click
  const b = await ev(() => { const p = window.__game.lab().pedestals[0]; return { x: p.button.x, y: p.button.y, z: p.button.z, name: p.def.name }; });
  await g('pose', b.x + 1.2, b.z, Math.PI / 2, Math.atan2(b.y - 1.72, 1.2));
  await g('step', 0.1);
  console.log('  pedestal prompt:', await ev(() => window.__game.lab().promptText));
  await press('primary');
  await g('step', 0.6);
  console.log('loose after press', await ev(() => Object.keys(window.__game.store.state.loose).length), 'credits', await ev(() => window.__game.store.state.credits));
  // refund: put the bought part on the pad, pull the lever
  await ev(() => { const lab = window.__game.lab(); const l = [...lab.loose.values()][0]; const r = lab.room.refund; l.obj.position.set(r.x, 0.3, r.z); l.rest = false; });
  await g('step', 0.6);
  await ev(() => window.__game.lab().shop.pull());
  await g('step', 1.5);
  console.log('after refund: loose', await ev(() => Object.keys(window.__game.store.state.loose).length), 'credits', await ev(() => window.__game.store.state.credits));
  await g('start', 'normal');
  for (let i = 0; i < 40 && (await g('loading')); i++) await page.waitForTimeout(250);
  await ev(() => { window.__game.game.input.locked = true; });
  await g('sample', 'orbital');
  await ev(() => { const lab = window.__game.lab(); lab.take(2, window.__game.hand()); lab.take(9, window.__game.hand()); lab.holdById('fin', window.__game.hand()); });
  await look(-4.6, 1.2, -7, 1.05, 0.2);
  await g('step', 0.8);
  console.log('held fin scale', await ev(() => { const lab = window.__game.lab(); const h = [...lab.held.values()][0]; return +(h.loose.obj.scale.x).toFixed(3); }), '(true 1:20 = 0.05)');
  await g('step', 0.4);
  await page.waitForTimeout(400);
  console.log('budget', JSON.stringify(await g('fps')));
  if (!process.env.NOSHOT) await shot('L1-mission-lab');
  const launched = await ev(() => { const gm = window.__game.game; const ok = gm.launch(true); return { ok, mode: gm.mode }; });
  console.log('LAUNCH from lab', JSON.stringify(launched));
};
