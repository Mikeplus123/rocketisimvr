// Held items: viewmodel + inventory HUD (phase 2). ONLY=n picks the slot.
export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  await g('skipWake');
  for (const f of ['flashlight', 'radio', 'keycard']) await g('storyFlag', f);
  await page.waitForTimeout(3000);
  await g('flashlightOn', true);
  await g('pose', 9.5, 3.5, 0.75, -0.12);
  await g('step', 0.8);
  const slot = Number(process.env.ONLY ?? 0);
  if (slot) { await g('press', 'slot' + slot); await g('step', 0.8); }
  console.log('inv', JSON.stringify(await ev(() => ({ s: window.__game.game.inventory.slots, c: window.__game.game.inventory.current }))));
  await shot('I1-viewmodel');
};
