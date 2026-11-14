// Mission Lab: build a rocket on the table through the real snap path, check the mirror, budget and launch readiness.
export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  for (let i = 0; i < 40 && (await g('loading')); i++) await page.waitForTimeout(250);
  await g('step', 0.3);
  const look = (x, z, tx, ty, tz) => g('pose', x, z, Math.atan2(-(tx - x), -(tz - z)), Math.atan2(ty - 1.72, Math.hypot(tx - x, tz - z)));
  await ev(() => { window.__labDefs = {}; });
  const ids = ['capsule', 'tank-kero-m', 'engine-hammer'];
  // parts come from the catalog through the lab (same object as the picker hands over)
  for (const [i, id] of ids.entries()) {
    await ev((id) => { const lab = window.__game.lab(); lab.holdById(id); }, id);
    await look(0, 2.2, 0, [0.95, 0.99, 0.975][i], 0.4);
    await ev(() => { window.__game.game.input.locked = true; });
    await g('step', 0.1);
    console.log('  prompt:', await ev(() => window.__game.lab().promptText));
    await ev(() => window.__game.game.input.pressed.add('primary'));
    await g('step', 0.05);
    const n = await ev(() => Object.keys(window.__game.lab().tree().nodes).length);
    console.log('placed', id, '-> parts', n);
  }
  const r = await ev(() => {
    const gm = window.__game.game; const lab = window.__game.lab();
    const lights = []; lab.scene.traverse((o) => { if (o.isLight) lights.push(o.type + (o.castShadow ? '*' : '')); });
    const full = lab.scene.getObjectByName('lab-full'), model = lab.scene.getObjectByName('lab-model');
    return { lights, fullParts: full.children.length, modelParts: model.children.filter((c) => c.userData.uid).length, modelScale: model.scale.x, stats: { mass: gm.stats.totalMass ?? gm.stats.mass, dv: gm.stats.deltaV ?? gm.stats.dv } };
  });
  console.log('LAB', JSON.stringify(r));
  await ev(() => window.__game.lab().holdById(null));
  await look(3.2, 4.2, -1.5, 1.6, -6);
  await g('step', 0.4);
  await page.waitForTimeout(400);
  console.log('budget', JSON.stringify(await g('fps')));
  await shot('L1-mission-lab');
  const launched = await ev(() => { const gm = window.__game.game; const ok = gm.launch(true); return { ok, mode: gm.mode }; });
  console.log('LAUNCH from lab', JSON.stringify(launched));
};
