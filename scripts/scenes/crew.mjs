// Crew modules: build a stack of crew parts, step inside, look down the cabin.
export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  for (let i = 0; i < 40 && (await g('loading')); i++) await page.waitForTimeout(250);
  await ev(() => { window.__game.game.input.locked = true; });
  const r = await ev(() => {
    const gm = window.__game; const s = gm.store.state; const lab = gm.lab();
    const ids = ['engine-hammer', 'tank-kero-m', 'science-lab', 'airlock', 'cupola', 'habitat', 'command-deck', 'capsule-2'];
    const defs = lab.pedestals.map((p) => p.def.id);
    return { missing: ids.filter((i) => !defs.includes(i)), pedestals: defs.length };
  });
  console.log('pedestals', JSON.stringify(r));
  await ev(() => window.__game.game.crewSample());
  await g('step', 0.2);
  console.log('lab budget', JSON.stringify(await g('fps')));
  await g('inside');
  await g('step', 0.3);
  await page.waitForTimeout(600);
  const info = await ev(() => { const it = window.__game.game.inside; return { rooms: it.rooms.map((r) => r.kind), seats: it.seats.length, figures: it.figures.length, rails: it.rails.length, length: it.length }; });
  console.log('interior', JSON.stringify(info));
  await g('pose', 0.1, 4.3, Math.PI, -0.08);
  await g('step', 0.3);
  await page.waitForTimeout(400);
  console.log('interior budget', JSON.stringify(await g('fps')));
  await shot('C1-crew-interior');
};
