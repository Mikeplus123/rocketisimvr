/**
 * Flight smoke test + screenshots (milestone 2A). Run `npm run build` first.
 *
 *   node scripts/flight-shots.mjs [name-filter]      software GL (works everywhere, slow)
 *   GPU=1 node scripts/flight-shots.mjs              real GPU (also prints FPS)
 *
 * Drives a whole flight through the debug API: launch console -> rollout ->
 * countdown -> lift-off -> Max-Q -> staging -> orbit (debug autopilot) ->
 * map -> debrief. The simulation clock is stepped explicitly, so the shots
 * are deterministic.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = 4176;
const OUT = 'screenshots';
const only = process.argv[2];
const gpu = !!process.env.GPU;
mkdirSync(OUT, { recursive: true });

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { shell: true, stdio: 'pipe' });
await new Promise((resolve) => {
  server.stdout.on('data', (d) => String(d).includes('Local') && resolve());
  setTimeout(resolve, 6000);
});

const browser = await chromium.launch({
  headless: !gpu || !process.env.HEADED,
  args: gpu
    ? ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--enable-webgl']
    : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(600000);
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));

const wait = (ms) => page.waitForTimeout(ms);
const g = (fn, ...args) => page.evaluate(([f, a]) => window.__game[f](...a), [fn, args]);
const state = () => g('flightState');
const shot = async (name) => {
  if (only && !name.includes(only)) return;
  await wait(gpu ? 250 : 900);
  await page.screenshot({ path: `${OUT}/${name}.png`, timeout: 600000 });
  const s = await state();
  console.log('saved', name, s ? `T+${s.met.toFixed(0)}s alt=${(s.alt / 1000).toFixed(1)}km v=${s.speed.toFixed(0)} mach=${s.mach.toFixed(2)} q=${(s.q / 1000).toFixed(1)}kPa` : '');
};
/** Step the flight until a condition on flightState() holds (checked every `chunk` seconds). */
const until = async (cond, chunk = 0.5, max = 4000) => {
  await page.evaluate(([src, chunk, max]) => {
    const test = new Function('s', `return (${src})(s)`);
    let t = 0;
    while (t < max) {
      const s = window.__game.flightState();
      if (!s || test(s)) break;
      window.__game.step(chunk);
      t += chunk;
    }
  }, [cond.toString(), chunk, max]);
};

try {
  await page.goto(`http://localhost:${PORT}/?debug`);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  if (gpu) console.log('renderer:', await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
  }));
  await wait(1000);
  await g('start', 'sandbox');
  await g('timeScale', 0);
  await g('step', 0.3);

  // ---- launch console: not ready (no rocket), then ready
  await g('pose', -6.2, 13.4, 0.33, 0.12);
  await g('step', 0.1);
  await shot('20-launch-console-not-ready');
  await g('sample', 'orbital');
  await g('step', 1.0);
  await shot('21-launch-console-ready');

  // ---- rollout
  await g('launch');
  await g('step', 1.6);
  await shot('22-rollout-hangar-doors');
  await g('step', 4.2);
  await shot('23-rollout-crawlerway');
  await g('step', 3.2);
  await shot('24-rollout-arriving');
  await until((s) => s.state === 'countdown', 0.1, 10);
  await g('step', 3.0);
  await shot('25-countdown-pad');
  await until((s) => s.phase === 'ignition', 0.1, 12);
  await g('step', 1.8);
  await shot('26-ignition-smoke');

  // ---- lift-off from the pad camera
  await until((s) => s.state === 'flying' && s.alt > 60, 0.05, 30);
  await shot('27-liftoff-pad-camera');
  await g('flightAutopilot', true);
  await until((s) => s.alt > 900, 0.1, 60);
  await g('flightCam', 'chase', 0.5, 0.05, 70);
  await g('step', 0.2);
  await shot('28-climb-chase');

  // ---- vapor cone at Mach 1, Max-Q
  await until((s) => s.mach >= 0.99, 0.05, 80);
  await g('flightCam', 'chase', 0.7, 0.18, 60);
  await g('step', 0.1);
  await shot('29-mach1-vapor-cone');
  await until((s) => s.met >= 34, 0.1, 80);
  await g('flightCam', 'ground');
  await g('step', 0.2);
  await shot('30-maxq-ground-tracking');

  // ---- booster separation
  await g('flightCam', 'chase', 0.9, 0.15, 75);
  await until((s) => s.stages >= 1, 0.05, 120);
  await g('step', 0.5);
  await shot('31-booster-separation');
  await g('flightCam', 'onboard');
  await until((s) => s.alt > 60000, 0.25, 200);
  await shot('32-onboard-earth-below');

  // ---- stage separation and high altitude with Earth's curvature
  await g('flightCam', 'chase', 1.0, 0.1, 60);
  await until((s) => s.stages >= 2, 0.05, 200);
  await g('step', 0.7);
  await shot('33-stage-separation');
  await until((s) => s.alt > 150000, 0.5, 400);
  await g('flightCam', 'chase', 2.2, 0.22, 55);
  await g('step', 0.2);
  await shot('34-high-altitude-curvature');

  // ---- orbit, map view
  await until((s) => s.inOrbit, 0.5, 3000);
  await g('flightAutopilot', false);
  await g('step', 1.5);
  await g('flightCam', 'chase', -0.6, -0.35, 45);
  await g('step', 0.2);
  await shot('35-orbit-achieved');
  await g('flightMap', true);
  await g('step', 2);
  await shot('36-map-view-orbit');
  await g('flightWarp', 1000);
  await g('step', 2.5);
  await shot('37-map-view-warp');
  await g('flightWarp', 1);
  await g('flightMap', false);

  // ---- debrief
  await g('flightEnd');
  await wait(600);
  await shot('38-debrief-orbit');

  // ---- a failure: turn hard at Max-Q
  await page.evaluate(() => window.__game.flight().retry());
  await g('flightLiftoff');
  await page.evaluate(() => {
    const G = window.__game;
    for (let i = 0; i < 4000; i++) {
      const s = G.flightState();
      if (s.state !== 'flying') break;
      G.game.input.simulateHold('pitchEast', s.q > 30000);
      G.step(0.05);
    }
    G.game.input.simulateHold('pitchEast', false);
    G.step(0.5);
  });
  await shot('39-breakup');
  await until((s) => s.state === 'debrief', 0.2, 20);
  await wait(600);
  await shot('40-debrief-breakup');

  // ---- back in the hangar
  await g('flightExit');
  await g('step', 0.5);
  await shot('41-back-in-hangar');

  if (gpu) {
    // frame rate on a real GPU: fly a fresh rocket for a few seconds of wall-clock time
    await g('timeScale', 1);
    await g('launch', true);
    await g('flightLiftoff');
    await wait(6000);
    console.log('fps (lift-off, ground camera):', JSON.stringify(await g('fps')));
    await g('flightCam', 'chase');
    await wait(5000);
    console.log('fps (chase):', JSON.stringify(await g('fps')));
  }
} finally {
  if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].join('\n'));
  else console.log('no page errors');
  await browser.close();
  server.kill();
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/f', '/t'], { shell: true });
  setTimeout(() => process.exit(0), 500);
}
