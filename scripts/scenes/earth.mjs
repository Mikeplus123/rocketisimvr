// Earth from a 400 km orbit: NASA Blue Marble on the day side (and Black Marble lights after sunset).
export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  for (let i = 0; i < 40 && (await g('loading')); i++) await page.waitForTimeout(250);
  await ev(() => { window.__game.game.input.locked = true; });
  await g('sample', 'crew');
  console.log('launch', await g('launch', true));
  await page.waitForTimeout(2500);
  console.log('nasa textures on the planet:', await ev(() => window.__game.flight().fs.earth.nasa));
  await g('flightOrbit', 400000);
  await g('step', 1);
  // look down at the planet from the cabin's place (cabin hidden)
  await ev(() => {
    const f = window.__game.flight();
    f.cockpit.root.visible = false;
    f.cockpit.placeCamera = (cam) => {
      const Q = cam.quaternion.constructor, V = cam.position.constructor, M = cam.matrix.constructor;
      cam.parent.updateWorldMatrix(true, false);
      const pq = cam.parent.getWorldQuaternion(new Q());
      const wq = new Q().setFromRotationMatrix(new M().lookAt(new V(0, 0, 0), new V(0.5, -0.82, -0.25), new V(0, 1, 0)));
      cam.quaternion.copy(pq.invert().multiply(wq));
    };
  });
  console.log('sun height here', await ev(() => +window.__game.flight().fs.frame.sun.y.toFixed(2)));
  await g('step', 0.5);
  await page.waitForTimeout(500);
  await shot('N1-blue-marble');
};
