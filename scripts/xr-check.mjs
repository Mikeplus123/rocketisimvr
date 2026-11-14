/**
 * Scripted WebXR check with IWER (Meta's Immersive Web Emulation Runtime) as an
 * emulated Quest 2: enter VR, use the in-world menu with the laser, walk, snap turn,
 * debug panel, B menu. Needs a build.   node scripts/xr-check.mjs   (GPU=1 for a real GPU)
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = 4176;
mkdirSync('screenshots', { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { shell: true, stdio: 'pipe' });
await new Promise((r) => {
  server.stdout.on('data', (d) => String(d).includes('Local') && r());
  setTimeout(r, 6000);
});
const gpu = !!process.env.GPU;
const browser = await chromium.launch({
  args: gpu ? ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--enable-webgl'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
await page.addInitScript({ path: 'node_modules/iwer/build/iwer.min.js' });
await page.addInitScript(() => {
  const dev = new window.IWER.XRDevice(window.IWER.metaQuest2);
  dev.installRuntime({ forceInstall: true });
  dev.position.set(0, 1.6, 0);
  window.__xr = dev;
});
let failed = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${extra}`);
};
const wait = (ms) => page.waitForTimeout(ms);
const state = () => page.evaluate(() => {
  const g = window.__game.game;
  const h = new (g.xr.rig.position.constructor)();
  g.xr.head(h);
  return {
    mode: g.mode, presenting: g.xr.presenting, menu: g.vrMenu.open, debug: g.debugPanel.visible,
    head: [h.x, h.y, h.z].map((v) => +v.toFixed(2)), yaw: +g.xr.headYaw().toFixed(2),
    left: g.xr.left.connected, right: g.xr.right.connected, lasers: g.xr.lasersOn,
    calls: g.render.renderer.info.render.calls, tris: g.render.renderer.info.render.triangles, log: g.debugPanel.log.slice(-4),
  };
});
/** Point the right controller at a menu button (by id) and pull the trigger. */
const clickMenu = async (id) => {
  const ok = await page.evaluate((id) => {
    const g = window.__game.game;
    const p = g.vrMenu.panel;
    const r = p.regions.find((q) => q.id === id);
    if (!r) return false;
    const V = g.xr.rig.position.constructor;
    const target = new V(((r.x + r.w / 2) / p.pw - 0.5) * p.wM, (0.5 - (r.y + r.h / 2) / p.ph) * p.hM, 0);
    p.mesh.localToWorld(target);
    const from = g.xr.head(new V()).add(new V(0.2, -0.3, -0.1));
    const rig = g.xr.rig;
    rig.updateMatrixWorld(true);
    const a = rig.worldToLocal(from.clone());
    const b = rig.worldToLocal(target.clone());
    const c = window.__xr.controllers.right;
    c.position.set(a.x, a.y, a.z);
    // look along a -> b (controller forward = -z)
    const m = new (p.mesh.matrix.constructor)().lookAt(a, b, new V(0, 1, 0));
    const q = new (p.mesh.quaternion.constructor)().setFromRotationMatrix(m);
    c.quaternion.set(q.x, q.y, q.z, q.w);
    return true;
  }, id);
  if (!ok) return false;
  await wait(250);
  await page.evaluate(() => window.__xr.controllers.right.updateButtonValue('trigger', 1));
  await wait(200);
  await page.evaluate(() => window.__xr.controllers.right.updateButtonValue('trigger', 0));
  await wait(300);
  return true;
};
try {
  await page.goto(`http://localhost:${PORT}/?debug`);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await wait(1500);
  check('immersive-vr supported', await page.evaluate(() => window.__game.game.xr.supported));
  await page.evaluate(() => void window.__game.game.enterVR());
  await wait(2500);
  let s = await state();
  check('session presenting', s.presenting);
  check('both controllers read from inputSources', s.left && s.right);
  check('in-world menu opens on session start', s.menu && s.lasers, JSON.stringify(s));
  check('rig at the lab entrance (head near x 0, z 4.5)', Math.abs(s.head[0]) < 0.3 && Math.abs(s.head[2] - 4.5) < 0.3 && s.head[1] > 1.4, JSON.stringify(s.head));
  check('menu click: Play / Continue', await clickMenu('resume'));
  s = await state();
  check('game is playing after the click, menu closed', s.mode === 'playing' && !s.menu, s.mode);
  const z0 = s.head[2];
  await page.evaluate(() => window.__xr.controllers.left.updateAxes('thumbstick', 0, -1));
  await wait(700);
  await page.evaluate(() => window.__xr.controllers.left.updateAxes('thumbstick', 0, 0));
  await wait(200);
  s = await state();
  check('left stick walks forward', s.head[2] < z0 - 0.5, `z ${z0} -> ${s.head[2]}`);
  const yaw0 = s.yaw;
  await page.evaluate(() => window.__xr.controllers.right.updateAxes('thumbstick', 1, 0));
  await wait(250);
  await page.evaluate(() => window.__xr.controllers.right.updateAxes('thumbstick', 0, 0));
  await wait(200);
  s = await state();
  check('right stick snap turn 30 deg', Math.abs(Math.abs(s.yaw - yaw0) - Math.PI / 6) < 0.05, `yaw ${yaw0} -> ${s.yaw}`);
  // physical crouch: real head height is kept
  await page.evaluate(() => (window.__xr.position.y = 0.9));
  await wait(300);
  s = await state();
  check('crouching lowers the view (no forced head height)', Math.abs(s.head[1] - 0.9) < 0.1, `y ${s.head[1]}`);
  await page.evaluate(() => (window.__xr.position.y = 1.6));
  await page.evaluate(() => window.__xr.controllers.left.updateButtonValue('x-button', 1));
  await wait(1400);
  await page.evaluate(() => window.__xr.controllers.left.updateButtonValue('x-button', 0));
  await wait(300);
  s = await state();
  check('hold X 1 s: wrist debug panel', s.debug);
  await page.evaluate(() => window.__xr.controllers.right.updateButtonValue('b-button', 1));
  await wait(200);
  await page.evaluate(() => window.__xr.controllers.right.updateButtonValue('b-button', 0));
  await wait(400);
  s = await state();
  check('B opens the menu and pauses', s.menu && s.mode === 'paused', s.mode);
  console.log('lab in VR:', s.calls, 'draw calls,', s.tris, 'triangles (both eyes)   log:', JSON.stringify(s.log));
  await page.screenshot({ path: 'screenshots/X1-vr-menu.png' });
  check('menu click: Exit VR', await clickMenu('exit'));
  await wait(600);
  s = await state();
  check('session ended', !s.presenting);
} finally {
  if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].join('\n'));
  console.log(failed ? `${failed} CHECK(S) FAILED` : 'ALL XR CHECKS PASSED');
  await browser.close();
  server.kill();
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/f', '/t'], { shell: true });
  setTimeout(() => process.exit(failed ? 1 : 0), 500);
}
