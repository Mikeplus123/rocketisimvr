/**
 * Frame-rate check for the flight scene on the real GPU. Run `npm run build` first.
 *   node scripts/flight-perf.mjs [low|medium|high]
 * Prints the average frame time in a few typical situations.
 */
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 4177;
const quality = process.argv[2] ?? 'medium';
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { shell: true, stdio: 'pipe' });
await new Promise((resolve) => {
  server.stdout.on('data', (d) => String(d).includes('Local') && resolve());
  setTimeout(resolve, 6000);
});
const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--enable-webgl', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const g = (fn, ...args) => page.evaluate(([f, a]) => window.__game[f](...a), [fn, args]);
/** Average frame time over `ms` of wall-clock time. */
const measure = (ms) => page.evaluate((ms) => new Promise((resolve) => {
  let n = 0;
  const t0 = performance.now();
  const tick = () => {
    n++;
    const t = performance.now() - t0;
    if (t >= ms) resolve({ ms: t / n, fps: (n * 1000) / t });
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}), ms);
const report = async (label) => {
  const r = await measure(3000);
  console.log(`${label.padEnd(44)} ${r.ms.toFixed(1).padStart(6)} ms  ${r.fps.toFixed(0).padStart(4)} fps`);
};

try {
  await page.goto(`http://localhost:${PORT}/?debug`);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await page.evaluate((q) => {
    localStorage.setItem('rocketsim.settings.v1', JSON.stringify({ quality: q }));
  }, quality);
  await page.reload();
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  console.log('quality:', quality);
  await g('start', 'sandbox');
  await page.waitForTimeout(500);
  await report('hangar (empty)');
  await g('sample', 'orbital');
  await page.waitForTimeout(800);
  await report('hangar with rocket');
  await g('launch', true);
  await page.waitForTimeout(1500);
  await report('pad, countdown, ground camera');
  await g('flightLiftoff');
  await page.waitForTimeout(2500);
  await report('lift-off smoke, ground camera');
  await g('flightAutopilot', true);
  await g('flightCam', 'chase', 0.5, 0.05, 70);
  await page.waitForTimeout(3000);
  await report('climb, chase camera (smoke trail)');
  await g('flightCam', 'onboard');
  await report('climb, onboard camera');
  await g('flightOrbit', 200000);
  await g('flightCam', 'chase', 0.6, -0.4, 50);
  await page.waitForTimeout(500);
  await report('orbit, chase camera looking at the Earth');
  await g('flightCam', 'chase', 0.6, 0.6, 50);
  await page.waitForTimeout(300);
  await report('orbit, chase camera looking at space');
  await g('flightMap', true);
  await report('map view');
} finally {
  if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].join('\n'));
  await browser.close();
  server.kill();
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/f', '/t'], { shell: true });
  setTimeout(() => process.exit(0), 500);
}
