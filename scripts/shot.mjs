/**
 * Ad-hoc screenshots for development: runs a scenario file against the build.
 *   node scripts/shot.mjs path/to/scenario.mjs
 * The scenario default-exports async ({ g, ev, shot, page }) => {}.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const PORT = 4175;
const OUT = 'screenshots';
mkdirSync(OUT, { recursive: true });
const scenario = (await import(pathToFileURL(resolve(process.argv[2])).href)).default;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { shell: true, stdio: 'pipe' });
await new Promise((r) => {
  server.stdout.on('data', (d) => String(d).includes('Local') && r());
  setTimeout(r, 6000);
});
const gpu = !!process.env.GPU;
const browser = await chromium.launch({
  args: gpu
    ? ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--enable-webgl', '--autoplay-policy=no-user-gesture-required']
    : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
const g = (fn, ...args) => page.evaluate(([f, a]) => window.__game[f](...a), [fn, args]);
const ev = (fn, arg) => page.evaluate(fn, arg);
const shot = async (name) => {
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/${name}.png`, timeout: 180000 });
  console.log('saved', name);
};
try {
  await page.goto(`http://localhost:${PORT}/?${process.env.Q ?? 'debug'}`);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await scenario({ g, ev, shot, page });
} finally {
  if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].join('\n'));
  await browser.close();
  server.kill();
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/f', '/t'], { shell: true });
  setTimeout(() => process.exit(0), 500);
}
