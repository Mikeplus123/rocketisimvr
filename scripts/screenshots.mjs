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
page.setDefaultTimeout(180000);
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
  // simulation time is driven explicitly with step() from here on (deterministic)
  await g('timeScale', 0);
  await g('step', 0.5);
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
  // in-page clicks: Playwright's pointer clicks wait for animation frames, which take
  // seconds each under software GL with the shop's backdrop blur
  await page.$eval('[data-part="tank-kero-m"] button', (b) => b.click());
  await page.$eval('[data-part="tank-hydro-m"] button', (b) => b.click());
  await wait(300);
  await shot('04-shop-tanks-bought');
  await g('closeShop');
  await g('step', 0.7);
  await g('pose', 3, 13, -0.9, 0.2);
  await g('step', 0.02);
  await wait(500);
  await shot('05a-delivery-crate');
  await g('step', 3);
  await wait(500);
  await shot('05-delivery-pads');

  // sample rocket
  await g('sample', 'orbital');
  await g('step', 0.8);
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
  await g('pose', 6.5, -9, 0.95, 0.4);
  await g('hold', 'fin');
  await g('step', 1);
  await wait(300);
  await shot('09-holding-fin-ghost');
  await g('sell', await page.evaluate(() => window.__game.game.life.heldUid));
  await g('step', 1.5);

  // elevator
  await g('lift', 16);
  await g('pose', -6.9, -13.2, -1.35, -0.1, 16.28);
  await g('step', 0.05);
  await wait(300);
  await shot('10-elevator-view');
  await g('lift', 0);
  await g('pose', -6.9, -8, 0.0, 0.05);
  await g('step', 0.05);
  await wait(300);
  await shot('11-elevator-ground');

  // looking back at the doors
  await g('pose', 2, -30, Math.PI, 0.18);
  await g('step', 0.05);
  await wait(500);
  await shot('12-doors-and-sky');

  // selling a part: mid-way through the hologram dissolve (debug sell plays at once)
  const padUid = await page.evaluate(() => Object.entries(window.__game.store.state.loose).find(([, l]) => l.pad === 0)?.[0]);
  await g('pose', 9.3, 9.2, -0.62, -0.12);
  await g('step', 0.05);
  await g('sell', padUid);
  await g('step', 0.36);
  await wait(300);
  await shot('13-sell-dissolve-mid');
  await g('step', 1);

  // lift console: crosshair on UP (white outline + label), then moving (green)
  await g('pose', -7.09, -14.0, 0, -0.23, 0.28);
  await g('step', 0.1);
  await wait(300);
  await shot('14a-lift-panel-hover');
  await g('press', 'primary');
  await g('step', 2);
  await g('pose', -6.6, -14.0, 0.1, -0.23, await page.evaluate(() => window.__game.game.world.elevator.deckY()));
  await g('step', 1 / 60);
  await wait(300);
  await shot('14b-lift-panel-moving');
  await g('press', 'primary');
  await g('step', 3);

  // a part resting on the raised platform (dropped from the hands, rode up with it)
  await g('lift', 14);
  const deck = await page.evaluate(() => window.__game.game.world.elevator.deckY());
  await g('pose', -7.8, -12.4, 0.3, -0.75, deck);
  await g('hold', 'tank-kero-s');
  await g('step', 1);
  await g('press', 'interact');
  await g('step', 3);
  await g('pose', -8.7, -11.7, -0.75, -0.3, deck);
  await g('step', 0.05);
  await wait(300);
  await shot('15-part-on-raised-lift');
  const audit = await g('audit');
  console.log('part audit:', JSON.stringify({ items: audit.items, scene: audit.inScene, problems: audit.problems }));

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
  setTimeout(() => process.exit(0), 500);
}
