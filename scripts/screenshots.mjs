/**
 * Visual smoke test: builds nothing itself - run `npm run build` first.
 * Serves dist/ with `vite preview`, drives the game through its debug API
 * and saves screenshots to ./screenshots.
 *
 *   node scripts/screenshots.mjs [name-filter]
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = 4173;
const URL = `http://localhost:${PORT}/?debug`;
const OUT = 'screenshots';
const only = process.argv[2];
mkdirSync(OUT, { recursive: true });

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { shell: true, stdio: 'pipe' });
await new Promise((resolve) => {
  server.stdout.on('data', (d) => String(d).includes('Local') && resolve());
  setTimeout(resolve, 6000);
});

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));

const wait = (ms) => page.waitForTimeout(ms);
const shot = async (name) => {
  if (only && !name.includes(only)) return;
  await page.screenshot({ path: `${OUT}/${name}.png`, timeout: 180000 });
  console.log('saved', name);
};
const g = (fn, ...args) => page.evaluate(([f, a]) => window.__game[f](...a), [fn, args]);

try {
  await page.goto(URL);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await wait(1500);
  await g('menuTime', 0.02);
  await wait(400);
  await shot('01-main-menu');

  await g('start', 'sandbox');
  await wait(1200);
  await shot('02-hangar-entrance');

  // shop
  await g('openShop');
  await wait(500);
  await g('shopTab', 'engine');
  await wait(400);
  await shot('03-shop-engines');
  await g('shopTab', 'tank');
  await wait(300);
  // buy two parts to show delivery
  await page.click('[data-part="tank-kero-m"] button');
  await page.click('[data-part="tank-hydro-m"] button');
  await wait(300);
  await shot('04-shop-tanks-bought');
  await g('closeShop');
  await wait(800);
  await g('skip', 0.7);
  await g('pose', 3, 13, -0.9, 0.2);
  await wait(500);
  await shot('05a-delivery-crate');
  await g('skip', 3);
  await wait(500);
  await shot('05-delivery-pads');

  // sample rocket
  await g('sample', 'orbital');
  await wait(800);
  await g('pose', 9, 6, 0.42, 0.42);
  await wait(600);
  await shot('06-rocket-on-mount');
  await g('pose', 5.5, -7, 0.72, 0.1);
  await wait(500);
  await shot('07-rocket-base-closeup');

  // wall display
  await g('pose', 13, 4, 0.33, 0.33);
  await wait(500);
  await shot('08-wall-display');

  // holding a part with a ghost preview (fins on the lower tank)
  await g('pose', 6.5, -9, 0.95, 0.06);
  await g('hold', 'fin');
  await wait(900);
  await shot('09-holding-fin-ghost');
  await g('press', 'interact');
  await wait(900);

  // elevator
  await g('lift', 16);
  await g('pose', -6.9, -13.2, -1.35, -0.1, 16.3);
  await wait(700);
  await shot('10-elevator-view');
  await g('lift', 0);
  await g('pose', -6.9, -8, 0.0, 0.05);
  await wait(500);
  await shot('11-elevator-ground');

  // looking back at the doors
  await g('pose', 2, -30, Math.PI, 0.18);
  await wait(500);
  await shot('12-doors-and-sky');

  const fps = await g('fps');
  console.log('perf (software GL):', JSON.stringify(fps));
  const stats = await page.evaluate(() => {
    const s = window.__game.stats();
    return { dv: Math.round(s.totalDeltaV), twr: +s.twr.toFixed(2), stable: s.stable, stages: s.stages.length, warnings: s.warnings.map((w) => w.text) };
  });
  console.log('sample rocket:', JSON.stringify(stats));
} finally {
  if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].join('\n'));
  await browser.close();
  server.kill();
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/f', '/t'], { shell: true });
}
