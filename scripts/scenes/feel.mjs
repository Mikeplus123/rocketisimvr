// Movement feel check: sprint until empty, measure step rhythm and stamina.
export default async ({ g, ev, shot, page }) => {
  await g('start', 'sandbox');
  await g('pose', 1.5, 40, 0);
  const sample = () => ev(() => { const p = window.__game.game.player; return { st: +p.stamina.toFixed(3), sp: +p.speed.toFixed(2), y: +window.__game.game.render.camera.position.y.toFixed(4), z: +p.position.z.toFixed(2), ui: +p.staminaUi().alpha.toFixed(2) }; });
  await g('holdKey', 'forward', true);
  await g('holdKey', 'sprint', true);
  const ys = [];
  for (let i = 0; i < 60; i++) { await g('step', 1 / 30); ys.push((await sample()).y); }
  console.log('sprint 2s', JSON.stringify(await sample()));
  console.log('cam y range', Math.min(...ys).toFixed(4), Math.max(...ys).toFixed(4));
  await shot('s04-sprint');
  await g('pose', 1.5, 40, 0);
  await g('step', 4.5);
  console.log('sprint 6.5s', JSON.stringify(await sample()));
  await g('holdKey', 'forward', false);
  await g('holdKey', 'sprint', false);
  await g('step', 1);
  console.log('stand 1s', JSON.stringify(await sample()));
  await g('step', 2.5);
  console.log('stand 3.5s', JSON.stringify(await sample()));
  await g('step', 2.5);
  console.log('stand 6s', JSON.stringify(await sample()));
};
