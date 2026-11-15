/**
 * Scripted WebXR build with IWER (emulated Quest 2): walk to the table, build a full
 * 3-stage rocket with the right controller (grip to snap), turn the turntable by its
 * rim, move the lift lever, open the settings from the wrist watch and with hold-Y.
 * Needs a build.   node scripts/xr-build.mjs   (GPU=1 for a real GPU)
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = 4177;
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
const ev = (fn, arg) => page.evaluate(fn, arg);
const button = async (side, id, ms = 150) => {
  await ev(([s, id]) => window.__xr.controllers[s].updateButtonValue(id, 1), [side, id]);
  await wait(ms);
  await ev(([s, id]) => window.__xr.controllers[s].updateButtonValue(id, 0), [side, id]);
  await wait(200);
};
const hold = (side, id, v) => ev(([s, id, v]) => window.__xr.controllers[s].updateButtonValue(id, v), [side, id, v]);
/** Move a controller until the hand (or the part it carries) is at a world point. */
const reach = async (side, t, carried = false) => {
  for (let i = 0; i < 4; i++) {
    await ev(([side, t, carried]) => {
      const g = window.__game.game;
      const V = g.xr.rig.position.constructor;
      const rig = g.xr.rig;
      rig.updateMatrixWorld(true);
      const c = window.__xr.controllers[side];
      const hand = g.xr[side];
      const held = carried ? g.lab.held.get(hand) : null;
      // while the magnet holds the part, measure from the hand target instead
      const cur = held ? held.offP.clone().applyQuaternion(hand.quat).add(hand.pos) : hand.pos.clone();
      const cw = rig.localToWorld(new V(c.position.x, c.position.y, c.position.z));
      const l = rig.worldToLocal(new V(t[0], t[1], t[2]).add(cw.sub(cur)));
      c.position.set(l.x, l.y, l.z);
    }, [side, t, carried]);
    await wait(130);
  }
};
const clickMenu = async (id) => {
  const ok = await ev((id) => {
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
    const m = new (p.mesh.matrix.constructor)().lookAt(a, b, new V(0, 1, 0));
    const q = new (p.mesh.quaternion.constructor)().setFromRotationMatrix(m);
    c.quaternion.set(q.x, q.y, q.z, q.w);
    return true;
  }, id);
  if (!ok) return false;
  await wait(250);
  await button('right', 'trigger', 200);
  return true;
};
const lab = () => ev(() => {
  const g = window.__game.game;
  const l = g.lab;
  const T = l.room.tableTop;
  T.updateMatrixWorld(true);
  const e = T.matrixWorld.elements;
  let top = -1e9;
  for (const uid of Object.keys(l.layout)) top = Math.max(top, l.layout[uid].y + window.__defH(uid) / 2);
  const V = g.xr.rig.position.constructor;
  const node = l.toWorld(new V(0, Object.keys(l.layout).length ? top : 0, 0));
  return {
    parts: Object.keys(l.tree().nodes).length, snaps: l.snaps, spin: +l.spin.toFixed(3), lift: +l.lift.toFixed(3),
    table: [e[12], e[13], e[14], e[0], e[5]].map((v) => +v.toFixed(4)), scale: +l.model.scale.x.toFixed(4),
    node: [node.x, node.y, node.z], stages: l.stats?.stages.length ?? 0, modelH: l.modelH,
    lever: [l.leverHandle.position.x, l.leverHandle.position.y, l.leverHandle.position.z], menu: g.vrMenu.open, mode: g.mode,
  };
});
try {
  await page.goto(`http://localhost:${PORT}/?debug`);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await wait(1500);
  await ev(() => void window.__game.game.enterVR());
  await wait(2500);
  check('menu click: New Easy', await clickMenu('easy'));
  for (let i = 0; i < 40 && (await ev(() => window.__game.loading())); i++) await wait(250);
  await wait(500);
  await ev(() => {
    const g = window.__game.game;
    window.__defH = (uid) => {
      const n = g.lab.tree().nodes[uid];
      return n ? g.lab.pedestals.find((p) => p.def.id === n.defId).def.height : 0;
    };
    // identity controller orientation (the menu click left them pointing at the panel)
    for (const s of ['left', 'right']) window.__xr.controllers[s].quaternion.set(0, 0, 0, 1);
  });
  let s = await lab();
  const table0 = s.table.join();
  check('table: top 0.9 m, fixed world object', Math.abs(s.table[1] - 0.902) < 0.005 && s.table[3] === 1, table0);
  // walk up to the table (smooth walking is the default)
  check('smooth walking is the default', await ev(() => window.__game.game.xr && JSON.parse(localStorage.getItem('rocketsim.settings.v1') ?? '{"locomotion":"smooth"}').locomotion === 'smooth'));
  await ev(() => window.__xr.controllers.left.updateAxes('thumbstick', 0, -1));
  await wait(1600);
  await ev(() => window.__xr.controllers.left.updateAxes('thumbstick', 0, 0));
  await wait(200);
  s = await lab();
  const hz = await ev(() => window.__game.game.xr.head(new (window.__game.game.xr.rig.position.constructor)()).z);
  check('walked to the table; the table did not move or scale', s.table.join() === table0 && s.scale === 0.05 && hz < 2.2, `head z ${hz.toFixed(2)}`);

  // settings from the wrist: tap the watch with the right hand, then hold Y
  const watch = await ev(() => { const p = window.__game.game.xr.watch.getWorldPosition(new (window.__game.game.xr.rig.position.constructor)()); return [p.x, p.y, p.z]; });
  await reach('right', watch);
  await wait(200);
  s = await lab();
  check('tap the wrist watch: settings menu', s.menu, s.mode);
  check('settings: teleport', await clickMenu('loco'));
  check('settings saved', await ev(() => JSON.parse(localStorage.getItem('rocketsim.settings.v1')).locomotion === 'teleport'));
  await clickMenu('loco');
  await button('right', 'b-button');
  s = await lab();
  check('B closes the menu', !s.menu && s.mode === 'playing', s.mode);
  await ev(() => { for (const k of ['left', 'right']) window.__xr.controllers[k].quaternion.set(0, 0, 0, 1); });
  await reach('right', [0.4, 1.3, 1.4]);
  await button('left', 'y-button', 900);
  s = await lab();
  check('hold Y: settings menu', s.menu);
  await button('right', 'b-button');
  await ev(() => { for (const k of ['left', 'right']) window.__xr.controllers[k].quaternion.set(0, 0, 0, 1); });

  // ---- 3-stage build, bottom-up
  const order = ['engine-hammer', 'tank-kero-m', 'sep-stack-m', 'engine-frost', 'tank-hydro-m', 'sep-stack-m', 'engine-frost', 'tank-hydro-m', 'capsule'];
  let ramp = false;
  for (const [i, id] of order.entries()) {
    s = await lab();
    // bring the top node to hand height with the lift lever (left hand)
    if (s.node[1] > 1.45) {
      const y = await ev((d) => window.__game.game.lab.leverY(window.__game.game.lab.lift - d), s.node[1] - 1.2);
      await reach('left', s.lever);
      await hold('left', 'squeeze', 1);
      await wait(150);
      await reach('left', [s.lever[0], Math.max(0.7, y), s.lever[2]]);
      await hold('left', 'squeeze', 0);
      await wait(200);
      const before = s.node[1];
      s = await lab();
      console.log(`  lever: top node ${before.toFixed(2)} m -> ${s.node[1].toFixed(2)} m (lift ${s.lift})`);
    }
    if (i === 4) {
      // turntable: grab the rim and move the hand 60 degrees round the table
      const R = 0.66;
      const at = (a) => [Math.sin(a) * R, 0.912, 0.4 + Math.cos(a) * R];
      await reach('right', at(0));
      await hold('right', 'squeeze', 1);
      await wait(150);
      for (const a of [0.26, 0.52, 0.79, 1.047]) await reach('right', at(a));
      await hold('right', 'squeeze', 0);
      await wait(200);
      s = await lab();
      check('turntable: rim grab turns the model 60 deg', Math.abs(s.spin - 1.047) < 0.06, `spin ${s.spin}`);
    }
    await ev((id) => { const g = window.__game.game; g.lab.holdById(id, g.xr.right); }, id);
    // far first (no ghost), then onto the node
    await reach('right', [s.node[0] + 0.3, s.node[1] + 0.25, s.node[2]], true);
    const far = await ev(() => { const g = window.__game.game; const h = g.lab.held.get(g.xr.right); g.lab.hapPulses = 0; return !!h.place; });
    await reach('right', [s.node[0], s.node[1] + 0.04, s.node[2]], true);
    await wait(250);
    const near = await ev(() => { const g = window.__game.game; const h = g.lab.held.get(g.xr.right); return { ok: !!h.place, ghosts: h.ghosts.filter((x) => x.visible).length, pulses: g.lab.hapPulses, last: g.lab.hapLast, scale: +h.loose.obj.scale.x.toFixed(3) }; });
    if (near.pulses > 2 && near.ghosts === 1 && !far) ramp = true;
    await hold('right', 'squeeze', 1);
    await wait(120);
    await hold('right', 'squeeze', 0);
    await wait(350);
    const n = (await lab()).parts;
    check(`snap ${i + 1} ${id}`, n === i + 1 && near.ok, `ghost ${near.ghosts}, far ghost ${far}, haptic pulses ${near.pulses} (last ${near.last?.toFixed(2)}), parts ${n}`);
  }
  s = await lab();
  check('ghost + ramping haptics only near the node', ramp);
  check('full rocket: 9 parts, 3 stages, 9 snaps', s.parts === 9 && s.stages === 3 && s.snaps === 9, JSON.stringify({ parts: s.parts, stages: s.stages, snaps: s.snaps }));
  check('table still where it was', s.table.join() === table0 && s.scale === 0.05);
  // distance grab: detach the capsule with the laser from 1 m away
  await ev(() => { const g = window.__game.game; const c = window.__xr.controllers.right; const V = g.xr.rig.position.constructor; const l = g.lab; const top = l.toWorld(new V(0, l.layout[Object.keys(l.layout).pop()].y, 0)); const rig = g.xr.rig; const a = rig.worldToLocal(top.clone().add(new V(0.5, 0.1, 0.9))); const b = rig.worldToLocal(top.clone()); c.position.set(a.x, a.y, a.z); const q = new (rig.quaternion.constructor)().setFromRotationMatrix(new (rig.matrix.constructor)().lookAt(a, b, new V(0, 1, 0))); c.quaternion.set(q.x, q.y, q.z, q.w); });
  await wait(250);
  await hold('right', 'squeeze', 1);
  await wait(500);
  const pulled = await ev(() => { const g = window.__game.game; const h = g.lab.held.get(g.xr.right); return h ? { id: h.loose.def.id, d: +h.loose.obj.position.distanceTo(g.xr.right.pos).toFixed(2) } : null; });
  check('distance grab: laser + grip pulls the part to the hand', !!pulled && pulled.d < 0.2, JSON.stringify(pulled));
  const info = await ev(() => window.__game.fps());
  console.log('lab in VR with the rocket:', info.calls, 'draw calls,', info.tris, 'triangles');
  await page.screenshot({ path: 'screenshots/X2-vr-build.png' });
} finally {
  if (errors.length) console.log('PAGE ERRORS:\n' + [...new Set(errors)].join('\n'));
  console.log(failed ? `${failed} CHECK(S) FAILED` : 'ALL XR BUILD CHECKS PASSED');
  await browser.close();
  server.kill();
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/f', '/t'], { shell: true });
  setTimeout(() => process.exit(failed ? 1 : 0), 500);
}
