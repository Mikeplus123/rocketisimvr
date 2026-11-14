// Doors restore their open / closed state from a save.
export default async ({ g, ev, page }) => {
  await g('start', 'normal'); await g('skipWake'); await g('step', 0.2); await g('toFacility'); await page.waitForTimeout(4500);
  const r = await ev(() => {
    const gm = window.__game.game;
    const doors = gm.world.wing.doors.filter((d) => !d.def.arch);
    doors[0].target = doors[0].open = 1; doors[1].target = doors[1].open = 0;
    gm.save();
    doors[0].target = doors[0].open = 0; doors[1].target = doors[1].open = 1;
    gm.continueGame('story');
    const d = gm.world.wing.doors.filter((x) => !x.def.arch);
    return { a: d[0].def.id + '=' + d[0].open, b: d[1].def.id + '=' + d[1].open };
  });
  console.log('DOORS after reload', JSON.stringify(r), r.a.endsWith('=1') && r.b.endsWith('=0') ? 'OK' : 'FAIL');
};
