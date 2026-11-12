/**
 * Behaviour checks for the launch and flight (milestone 2A), through the same
 * input actions the player uses. Run `npm run build` first.
 *   node scripts/flight-check.mjs          real GPU
 *   SOFT=1 node scripts/flight-check.mjs   software GL
 */
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 4179;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { shell: true, stdio: 'pipe' });
await new Promise((resolve) => {
  server.stdout.on('data', (d) => String(d).includes('Local') && resolve());
  setTimeout(resolve, 6000);
});
const browser = await chromium.launch({
  args: process.env.SOFT
    ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl']
    : ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(300000);
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
const g = (fn, ...args) => page.evaluate(([f, a]) => window.__game[f](...a), [fn, args]);
const st = () => g('flightState');
let failed = 0;
const check = (name, ok, info) => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info !== undefined ? `  ${typeof info === 'string' ? info : JSON.stringify(info)}` : ''}`);
};
const until = async (cond, chunk = 0.25, max = 4000) => {
  await page.evaluate(([src, chunk, max]) => {
    const test = new Function('s', `return (${src})(s)`);
    for (let t = 0; t < max; t += chunk) {
      const s = window.__game.flightState();
      if (!s || test(s)) break;
      window.__game.step(chunk);
    }
  }, [cond.toString(), chunk, max]);
};
const fresh = async (kind) => {
  await page.evaluate(() => window.__game.flight()?.active && window.__game.flightExit());
  await g('start', 'sandbox');
  await g('timeScale', 0);
  await g('step', 0.2);
  if (kind) {
    await g('sample', kind);
    await g('step', 0.6);
  }
};

try {
  await page.goto(`http://localhost:${PORT}/?debug`);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });

  // ---- launch console gating
  await fresh(null);
  check('empty mount: launch is refused', (await g('launch')) === false);
  check('still in the hangar', (await page.evaluate(() => window.__game.game.mode)) === 'playing');

  // ---- rollout, skip, countdown, lift-off
  await fresh('orbital');
  const parts = await page.evaluate(() => window.__game.stats().partCount);
  check('sample rocket: launch accepted', (await g('launch')) === true);
  let s = await st();
  check('rollout cinematic running', s.state === 'rollout', s.state);
  await g('step', 1.0);
  check('first rollout shot uses the hangar', (await page.evaluate(() => window.__game.flight().view)) === 'hangar');
  await g('press', 'stage');
  await g('step', 0.1);
  s = await st();
  check('Space skips the rollout', s.state === 'countdown', s.state);
  await g('press', 'stage');
  await g('step', 0.2);
  check('Space does not stage during the countdown', (await st()).stages === 0);
  await until((x) => x.phase === 'ignition', 0.1, 15);
  await g('step', 1.0);
  s = await st();
  check('engines ignite at T-3 while the clamps hold', s.phase === 'ignition' && s.alt === 0 && s.throttle > 0.9, { phase: s.phase, alt: s.alt });
  await until((x) => x.state === 'flying', 0.1, 10);
  await g('step', 2.0);
  s = await st();
  check('lift-off at T-0', s.state === 'flying' && s.alt > 5, { alt: s.alt, met: s.met });

  // ---- throttle
  await g('holdKey', 'throttleDown', true);
  await g('step', 3.0);
  await g('holdKey', 'throttleDown', false);
  s = await st();
  check('Ctrl throttles down but keeps a non-restartable engine alive (10%)', Math.abs(s.throttle - 0.1) < 0.03, s.throttle);
  await g('press', 'throttleFull');
  await g('step', 1.5);
  check('Z = full throttle', (await st()).throttle > 0.95);

  // ---- pitch
  await until((x) => x.alt > 1000, 0.1, 60);
  const p0 = (await st()).pitch;
  await g('holdKey', 'pitchEast', true);
  await g('step', 1.2);
  await g('holdKey', 'pitchEast', false);
  await g('step', 1.5);
  const p1 = (await st()).pitch;
  check('D tilts east smoothly', p1 < p0 - 3 && p1 > p0 - 20, { from: p0, to: p1 });
  await g('step', 2.0);
  const p2 = (await st()).pitch;
  check('stability hold keeps the angle after release', Math.abs(p2 - p1) < 2.5, { p1, p2 });

  // ---- staging lock
  await g('press', 'stage');
  await g('step', 0.1);
  await g('press', 'stage');
  await g('step', 0.1);
  s = await st();
  check('double press drops only one stage', s.stages === 1 && s.debris === 2, { stages: s.stages, debris: s.debris });

  // ---- pause menu
  const met0 = (await st()).met;
  await page.evaluate(() => window.__game.game.pause());
  await g('step', 1.0);
  const menu = await page.evaluate(() => [...document.querySelectorAll('.menu .btn')].map((b) => b.firstChild.textContent));
  check('pause menu offers restart / end / return', ['Resume', 'Restart flight', 'End flight', 'Return to hangar'].every((x) => menu.includes(x)), menu);
  check('time stands still while paused', Math.abs((await st()).met - met0) < 1e-6);
  await page.evaluate(() => window.__game.game.resume());
  await g('step', 0.5);
  check('resume continues the flight', (await st()).met > met0 + 0.3);

  // ---- map + prograde + cameras
  await g('press', 'map');
  await g('step', 0.1);
  check('M opens the map', (await page.evaluate(() => window.__game.flight().view)) === 'map');
  await g('press', 'map');
  await g('step', 0.1);
  await g('press', 'prograde');
  await g('step', 0.1);
  check('T switches prograde hold on (advanced computer)', (await page.evaluate(() => window.__game.flight().sim.input.sas)) === 'prograde');
  await g('press', 'camera');
  await g('step', 0.1);
  const cam = await page.evaluate(() => window.__game.flight().cams.mode);
  check('C cycles the camera', cam === 'onboard' || cam === 'chase', cam);

  // ---- autopilot to orbit, time warp limits, end -> debrief
  await g('flightAutopilot', true);
  s = await st();
  check('warp is capped at 4x while engines burn', s.warp === 4, s.warp);
  await until((x) => x.inOrbit, 0.5, 3000);
  await g('flightAutopilot', false);
  await g('step', 1);
  s = await st();
  check('autopilot reaches orbit', s.inOrbit && s.peri > 140000, { apo: s.apo, peri: s.peri, met: s.met });
  check('in orbit with engines off: 1000x warp allowed', s.warp === 1000, s.warp);
  const hint = await page.evaluate(() => document.querySelector('.f-hint').textContent);
  check('orbit: the HUD offers to end the flight', hint.includes('ORBIT ACHIEVED'), hint);
  await page.keyboard.press('Enter');
  await g('step', 0.3);
  s = await st();
  check('Enter ends the flight and opens the debrief', s.state === 'debrief' && s.result.outcome === 'orbit', s.result);
  const title = await page.evaluate(() => document.querySelector('.debrief h1')?.textContent);
  check('debrief says ORBIT ACHIEVED', title === 'ORBIT ACHIEVED', title);

  // ---- retry (straight to the pad), then back to the hangar
  await page.evaluate(() => document.querySelector('.debrief [data-a="retry"]').click());
  await g('step', 0.5);
  s = await st();
  check('Retry puts the same rocket back on the pad', s.state === 'countdown' && s.alt === 0 && s.stages === 0, s.state);
  await page.evaluate(() => window.__game.flightEnd());
  await g('step', 0.5);
  const back = await page.evaluate(() => ({ mode: window.__game.game.mode, parts: window.__game.stats().partCount, audit: window.__game.audit().problems, flight: window.__game.flight().active }));
  check('leaving during the countdown returns to the hangar', back.mode === 'playing' && !back.flight, back);
  check('the rocket is back exactly as built', back.parts === parts && back.audit.length === 0, back);

  // ---- too heavy: stays on the pad, advisor explains
  await fresh('heavy');
  await g('launch', true);
  await until((x) => x.state === 'flying', 0.1, 20);
  await g('step', 6);
  s = await st();
  check('TWR < 1: the rocket stays on the pad with engines running', s.alt === 0 && s.throttle > 0.9, { alt: s.alt });
  const callouts = await page.evaluate(() => document.querySelector('.f-callouts').textContent + ' ' + document.querySelector('.f-hint').textContent);
  check('advisor explains the missing lift-off', /too weak|not lifting off/.test(callouts), callouts.slice(0, 120));
  await page.keyboard.press('Enter');
  await g('step', 0.3);
  check('debrief: NO LIFT-OFF', (await page.evaluate(() => document.querySelector('.debrief h1')?.textContent)) === 'NO LIFT-OFF');
  await page.evaluate(() => document.querySelector('.debrief [data-a="hangar"]').click());
  await g('step', 0.3);

  // ---- straight up and back down: crash / break-up and an explanation
  await fresh('small');
  await g('launch', true);
  await until((x) => x.state === 'flying', 0.1, 20);
  await g('flightWarp', 4);
  await until((x) => x.state !== 'flying' || x.met > 90, 0.5, 400);
  await g('flightWarp', 50);
  await until((x) => x.state === 'debrief', 1, 6000);
  s = await st();
  const why = await page.evaluate(() => document.querySelector('.debrief .analysis')?.textContent ?? '');
  check('small rocket straight up: comes back down and ends in the debrief', s.state === 'debrief' && ['crash', 'breakup'].includes(s.result.outcome), s.result);
  check('debrief explains the gravity turn', why.includes('straight up') && why.includes('gravity turn'), why.slice(0, 100));
  await page.evaluate(() => document.querySelector('.debrief [data-a="hangar"]').click());
  await g('step', 0.3);
  check('back in the hangar', (await page.evaluate(() => window.__game.game.mode)) === 'playing');
} catch (e) {
  failed++;
  console.log('ERROR', e);
} finally {
  if (errors.length) {
    failed++;
    console.log('PAGE ERRORS:\n' + [...new Set(errors)].join('\n'));
  }
  console.log(failed ? `\n${failed} check(s) failed` : '\nall flight checks passed');
  await browser.close();
  server.kill();
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/f', '/t'], { shell: true });
  setTimeout(() => process.exit(failed ? 1 : 0), 500);
}
