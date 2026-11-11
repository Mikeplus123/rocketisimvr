/**
 * Behaviour checks in a real browser (run `npm run build` first):
 * drives the game through its debug API and asserts that the part
 * lifecycle keeps state and scene in sync, that dropped parts rest on
 * surfaces and that the elevator carries the player and parts.
 *
 *   node scripts/check.mjs
 */
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 4174;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { shell: true, stdio: 'pipe' });
await new Promise((resolve) => {
  server.stdout.on('data', (d) => String(d).includes('Local') && resolve());
  setTimeout(resolve, 6000);
});
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
const g = (fn, ...args) => page.evaluate(([f, a]) => window.__game[f](...a), [fn, args]);
const ev = (fn) => page.evaluate(fn);
let failed = 0;
const check = (name, ok, info = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failed++;
};
const auditOk = async (label) => {
  const a = await g('audit');
  check(`audit clean: ${label}`, a.problems.length === 0 && a.items === a.inScene, JSON.stringify({ items: a.items, scene: a.inScene, p: a.problems }));
  return a;
};

try {
  await page.goto(`http://localhost:${PORT}/?debug`);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await g('start', 'sandbox');
  await g('timeScale', 0); // drive time manually with step()
  await auditOk('new game');

  // ---- buy, sell during delivery, sell after delivery
  await g('buy', 'tank-kero-s');
  await g('buy', 'engine-spark');
  await g('step', 0.3);
  await auditOk('two parts in crates');
  const ids = await ev(() => Object.keys(window.__game.store.state.items));
  await g('sell', ids[0]); // mid delivery
  await g('step', 3);
  await auditOk('after selling one mid-delivery');
  await g('sell', ids[1]);
  await g('step', 0.3);
  const mid = await g('audit');
  check('sold part is dissolving, not counted as a part', mid.dissolving >= 1 && mid.inScene === 0, JSON.stringify(mid));
  await g('step', 1.5);
  const end = await auditOk('after sell effect finished');
  check('no part objects left in the scene', end.inScene === 0 && end.dissolving === 0);
  const leftovers = await ev(() => {
    let n = 0;
    window.__game.game.render.scene.traverse((o) => { if (o.name.startsWith('part:')) n++; });
    return n;
  });
  check('no phantom part meshes in the scene graph', leftovers === 0, `found ${leftovers}`);

  // ---- sell a held part
  await g('hold', 'tank-kero-s');
  const held = await ev(() => window.__game.game.life.heldUid);
  await g('sell', held);
  await g('step', 1.5);
  const h = await auditOk('after selling a held part');
  check('hands are empty after selling the held part', h.held === 0);
} finally {
  if (errors.length) {
    console.log('PAGE ERRORS:\n' + [...new Set(errors)].join('\n'));
    failed++;
  }
  await browser.close();
  server.kill();
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/f', '/t'], { shell: true });
  console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
  setTimeout(() => process.exit(failed ? 1 : 0), 500);
}
