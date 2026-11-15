// Cockpit flight end to end with a scripted pilot: T-60 with a hold, ignition, corridor, staging, coast, BOOST, orbit.
export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  for (let i = 0; i < 40 && (await g('loading')); i++) await page.waitForTimeout(250);
  await ev(() => { window.__game.game.input.locked = true; });
  await g('sample', 'crew');
  console.log('launch', await g('launch', true));
  const press = (a) => ev((a) => window.__game.game.input.pressed.add(a), a);
  const hold = (a, on) => ev(([a, on]) => window.__game.game.input.simulateHold(a, on), [a, on]);
  const st = () => ev(() => { const f = window.__game.flight(); const d = f.cockpit; const s = f.sim; return { state: f.state, count: +f.count.toFixed(1), hold: d.holding, phase: s.phase, alt: Math.round(s.alt / 100) / 10, pitch: Math.round(s.pitchDeg), err: d.corridor ? Math.round(d.corridor[0]) : null, thr: +s.input.throttle.toFixed(2), stress: +s.stress.toFixed(2), apo: Math.round(s.orbit.apoAlt / 1000), peri: Math.round(s.orbit.periAlt / 1000), coast: d.coast, glow: d.stageGlow, boostHere: d.boostHere, orbit: s.inOrbit, fuel: d.fuel.map((x) => +x.toFixed(2)), sub: d.subText, feed: d.feeds.selected, frames: d.feeds.frames, latch: d.boostLatch, warp: d.warp, t: Math.round(s.met), brace: +d.brace.toFixed(1) }; });
  await press('sw3'); await g('step', 0.2);
  console.log('out of order ->', (await st()).sub);
  await press('sw1'); await g('step', 0.2); await press('sw2'); await g('step', 0.2);
  await ev(() => { window.__game.flight().count = 12; });
  await g('step', 4);
  console.log('hold?', JSON.stringify(await st()));
  for (const k of ['sw3', 'sw4', 'sw5']) { await press(k); await g('step', 0.2); }
  await g('step', 1);
  await press('cover'); await g('step', 0.3); await press('stage');
  await g('step', 6.5);
  console.log('liftoff', JSON.stringify(await st()));
  await ev(() => { const f = window.__game.flight(); f.debugWarp = 2; f.cockpit.pitch = 0.05; });
  let shotDone = false;
  for (let i = 0; i < 4000; i++) {
    const s = await st();
    if (s.state !== 'flying') { console.log('ended', JSON.stringify(s)); break; }
    if (s.err !== null) { await hold('pitchEast', s.err > 3); await hold('pitchWest', s.err < -3); } else { await hold('pitchEast', false); await hold('pitchWest', false); }
    if (s.glow) await press('stage');
    await hold('boost', !!s.boostHere && !s.orbit);
    if (s.stress > 0.75) await press('throttleDown'); else if (s.stress < 0.4 && s.thr < 0.9 && !s.coast) await press('throttleUp');
    if (!shotDone && s.alt > 9 && s.err !== null) { shotDone = true; await ev(() => { window.__game.flight().debugWarp = 1; }); await g('step', 0.3); await page.waitForTimeout(400); await shot('E1-flight-corridor'); console.log('at shot', JSON.stringify(s)); await ev(() => { window.__game.flight().debugWarp = 2; }); }
    if (i % 160 === 0) console.log(JSON.stringify(s));
    if (s.orbit) { console.log('ORBIT', JSON.stringify(s)); break; }
    await g('step', 0.25);
  }
  console.log('report', JSON.stringify(await ev(() => window.__game.flight().report)));
};
