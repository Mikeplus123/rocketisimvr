// Phase 5: cockpit pre-launch checklist, lift-off, flight to orbit, dark Earth view.
export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  await g('skipWake');
  await g('step', 0.2);
  await g('toFacility');
  await page.waitForTimeout(1400);
  await g('step', 0.3);
  await g('storyReady');
  await g('storySample', process.env.DESIGN || 'C');
  await g('step', 0.5);
  console.log('stats', JSON.stringify(await ev(() => { const s = window.__game.stats(); return { dv: Math.round(s.totalDeltaV), twr: +s.twr.toFixed(2), stable: s.stable, warn: s.warnings.map((w) => w.id) }; })));
  console.log('launch', await g('launch', true));
  await page.waitForTimeout(500);
  await g('step', 1);
  const cp = () => ev(() => { const c = window.__game.cockpit(); const s = window.__game.flightState(); return JSON.stringify({ main: c.main, pumps: c.pumps, guide: c.guideAligned, armed: c.armed, ign: c.ignited, t: +c.countdownLeft.toFixed(1), state: s.state, alt: Math.round(s.alt), thr: +s.throttle.toFixed(2) }); });
  await shot('k01-cockpit-dark');
  for (const k of ['sw1', 'sw2', 'sw3']) { await g('press', k); await g('step', 0.3); }
  await g('step', 3.2);
  await g('press', 'sw4'); await g('step', 0.2);
  await g('press', 'throttleFull'); await g('step', 0.2);
  console.log('armed', await cp());
  await shot('k02-cockpit-checklist');
  await g('step', 6.9);
  console.log('T-3', await cp());
  await g('press', 'sw5'); await g('step', 3.5);
  console.log('ignition', await cp());
  await g('step', 3);
  console.log('liftoff', await cp());
  await shot('k03-cockpit-liftoff');
  await g('flightAutopilot', true);
  for (let i = 0; i < 40; i++) {
    await g('step', 10);
    const s = await g('flightState');
    if (s.inOrbit || s.result || s.state !== 'flying') { console.log('end', JSON.stringify(s)); break; }
    if (i % 5 === 0) console.log('t', Math.round(s.met), 'alt', Math.round(s.alt / 1000), 'km apo', Math.round(s.apo / 1000), 'peri', Math.round(s.peri / 1000), 'stages', s.stages);
  }
  const s = await g('flightState');
  console.log('final', JSON.stringify({ inOrbit: s.inOrbit, apo: Math.round(s.apo / 1000), peri: Math.round(s.peri / 1000), act: (await g('story')).act }));
  await g('flightAutopilot', false);
  await g('cockpitSet', 'breaker', false);
  await g('step', 1);
  await shot('k04-cockpit-orbit');
  // coast to the night side
  await g('cockpitSet', 'coast', true);
  await g('step', 2.6);
  await g('cockpitSet', 'coast', false);
  await g('cockpitSet', 'breaker', false);
  await g('step', 0.5);
  await shot('k05-window-night');
  await g('cockpitSet', 'pitch', -0.55);
  await g('step', 0.3);
  await shot('k06-window-night-down');
  // act 2: trans-lunar injection (debug assist), then coast to the Moon
  console.log('tli', JSON.stringify(await g('tliAssist')));
  await g('cockpitSet', 'breaker', false);
  await g('step', 1);
  await shot('k07-after-tli');
  await g('cockpitSet', 'coast', true);
  for (let i = 0; i < 80; i++) {
    await g('step', 2);
    const st = await ev(() => { const f = window.__game.flight(); return { cin: f.cinematic, moon: Math.round(f.sim.moonDistance / 1e6), dose: +f.cockpit.dose.toFixed(2), act: window.__game.story().act }; });
    if (i % 8 === 0) console.log('coast', JSON.stringify(st));
    if (st.cin !== null) { console.log('transmit!', JSON.stringify(st)); break; }
  }
  await g('step', 8);
  await shot('k08-ending-dark');
  await g('step', 16);
  await shot('k09-ending-lights');
  await page.waitForTimeout(500);
  await g('step', 12);
  await page.waitForTimeout(3500);
  await shot('k10-epilogue');
  console.log(JSON.stringify(await g('fps')));
};
