// The opening (phase 4): blink awake in the car, shove the door, pole falls, first contact, glovebox, walk events, crank.
export default async ({ g, ev, shot, page }) => {
  const flags = () => ev(() => { const f = window.__game.story().flags; return Object.keys(f).filter((k) => f[k] && !k.startsWith('said:')).join(' '); });
  const aim = (yaw, pitch) => ev(([y, p]) => { const pl = window.__game.game.player; pl.targetYaw = pl.yaw = y; pl.targetPitch = pl.pitch = p; }, [yaw, pitch]);
  const aimAt = async (name) => {
    const a = await ev((n) => {
      const f = window.__game.field();
      const c = window.__game.game.render.camera.position;
      const o = n === 'door' ? f.sedan.door.children[f.sedan.door.children.length - 1] : n === 'glove' ? f.sedan.glovebox.children[f.sedan.glovebox.children.length - 1] : f.cardObj;
      o.updateWorldMatrix(true, false);
      const m = o.matrixWorld.elements;
      return { p: [m[12], m[13], m[14]], e: [c.x, c.y, c.z] };
    }, name);
    await aim(Math.atan2(-(a.p[0] - a.e[0]), -(a.p[2] - a.e[2])), Math.atan2(a.p[1] - a.e[1], Math.hypot(a.p[0] - a.e[0], a.p[2] - a.e[2])));
  };
  console.log('words >15:', JSON.stringify(await ev(async () => (await import('/src/story/script.ts').catch(() => null))?.scriptWordCheck?.() ?? 'n/a (bundled)')));
  await g('start', 'normal');
  await g('step', 3.0);
  await shot('O1-blink');
  await g('step', 5.5);
  console.log('t=8.5 seated:', await ev(() => !!window.__game.game.player.seat), '| flags:', await flags());
  // early shove must do nothing before the blink is over -> now shove three times
  await aimAt('door');
  await g('step', 0.2);
  await g('holdKey', 'interact', true);
  await g('step', 1.2);
  await shot('O2-door-shove');
  await g('step', 2.2);
  await g('holdKey', 'interact', false);
  await g('step', 2.0);
  console.log('after shoves seated:', await ev(() => !!window.__game.game.player.seat), '| flags:', await flags());
  await aim(1.2, 0.1);
  await g('step', 2.4);
  await shot('O3-pole-falling');
  await g('step', 6);
  console.log('after pole | flags:', await flags());
  // back to the car: radio, glovebox, badge
  const car = await ev(() => { const o = window.__game.field().opening.outPos; return [o.x, o.z]; });
  await g('pose', car[0], car[1], 0);
  await g('storyFlag', 'flashlight');
  await g('flashlightOn', true);
  await aimAt('glove');
  await g('step', 0.3);
  await g('press', 'interact');
  await g('step', 1.0);
  await aimAt('card');
  await g('step', 0.4);
  await shot('O4-glovebox-badge');
  await g('press', 'interact');
  await g('step', 0.3);
  console.log('after glovebox | flags:', await flags());
  await g('storyFlag', 'radio');
  // the walk: events by distance
  for (const z of [-25, -60, -104]) {
    await g('pose', 0, z, 0, 0.12);
    await g('step', z === -60 ? 1.6 : 0.5);
    if (z === -60) await shot('O5-satellite');
    await g('step', 6);
  }
  console.log('after walk | flags:', await flags());
  // gate: swipe, then crank
  await g('pose', 5.8, -146.0, 0, -0.3);
  await g('step', 0.3);
  await g('press', 'interact');
  await g('step', 0.5);
  await g('pose', 4.6, -148.0, -0.2, -0.3);
  await g('step', 0.3);
  await g('holdKey', 'interact', true);
  await g('step', 5);
  await shot('O6-crank');
  await g('step', 7);
  await g('holdKey', 'interact', false);
  console.log('after crank | flags:', await flags());
  console.log('dropped lines:', JSON.stringify(await ev(() => window.__game.game.story.radio.dropped)));
};
