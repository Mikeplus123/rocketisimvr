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
const ev = (fn, arg) => page.evaluate(fn, arg);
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

  // ---- sold while the shop is open: removed at once, the effect plays when it closes
  await g('buy', 'nose-s');
  await g('step', 3);
  await g('openShop');
  await g('sell', await ev(() => Object.keys(window.__game.store.state.items)[0]));
  await g('step', 2);
  const inShop = await g('audit');
  check('sold in the shop: gone from state, effect waits for the shop to close', inShop.items === 0 && inShop.inScene === 0 && inShop.dissolving === 1, JSON.stringify(inShop));
  await g('closeShop');
  await g('step', 1.5);
  const closed = await auditOk('after closing the shop');
  check('queued sell effect played and cleaned up', closed.dissolving === 0);

  // ---- sell a held part
  await g('hold', 'tank-kero-s');
  const held = await ev(() => window.__game.game.life.heldUid);
  await g('sell', held);
  await g('step', 1.5);
  const h = await auditOk('after selling a held part');
  check('hands are empty after selling the held part', h.held === 0);

  // ---- drop: falls, bounces, rests upright on the floor
  await g('pose', 0, 20, 0, -0.2);
  await g('step', 0.1);
  await g('hold', 'tank-kero-s');
  await g('step', 1);
  const heldPos = await ev(() => {
    const g = window.__game.game;
    const v = g.views.get(g.life.heldUid);
    const c = g.render.camera.position;
    return { y: v.group.position.y, d: v.group.position.distanceTo(c) };
  });
  check('held part floats in front of the camera', heldPos.d > 1.5 && heldPos.d < 6, JSON.stringify(heldPos));
  await g('press', 'interact');
  await g('step', 3);
  const dropped = await ev(() => {
    const g = window.__game.game;
    const b = [...g.life.physics.bodies.values()][0];
    return b && { y: b.y, h: b.h, support: b.support, tilt: Math.abs(b.tiltX) + Math.abs(b.tiltZ), held: g.life.heldUid };
  });
  check('dropped part rests upright on the floor', dropped && dropped.support === 'floor' && Math.abs(dropped.y - dropped.h) < 1e-3 && dropped.tilt < 0.01, JSON.stringify(dropped));
  await auditOk('after dropping');

  // ---- detach from a sample rocket: children fall off and settle
  await g('sample', 'orbital');
  await g('step', 0.5);
  const tankUid = await ev(() => {
    const s = window.__game.store.state;
    return Object.values(s.rocket.nodes).find((n) => n.defId === 'tank-kero-m' && n.children.length > 2).uid;
  });
  await ev(() => window.__game.game.assembly.detach(Object.values(window.__game.store.state.rocket.nodes).find((n) => n.defId === 'tank-kero-m' && n.children.length > 2).uid));
  check('detached part is in the hands', (await ev(() => window.__game.game.life.heldUid)) === tankUid);
  await g('step', 6);
  const fallen = await ev(() => [...window.__game.game.life.physics.bodies.values()].map((b) => ({ uid: b.uid, s: b.support, bottom: +(b.y - b.h).toFixed(3) })));
  check('everything that fell off has come to rest on a surface', fallen.length > 3 && fallen.every((b) => b.s !== null), JSON.stringify(fallen));
  await auditOk('after detaching a loaded tank');
  await g('sell', tankUid);
  await g('step', 1.5);
  await auditOk('after selling the detached tank');

  // ---- elevator: click toggles, works while holding a part
  await g('start', 'sandbox');
  await g('timeScale', 0);
  const lift = () => ev(() => {
    const e = window.__game.game.world.elevator;
    return { h: e.height, v: e.motion.velocity, cmd: e.motion.command };
  });
  // stand on the platform, look at the UP button
  await g('pose', -7.09, -14.6, 0, -0.33, 0.28);
  await g('step', 0.2);
  const hover = await ev(() => window.__game.game.assembly.prompt.text);
  check('crosshair on UP shows the click label', hover === 'Click — Move up', hover);
  await g('press', 'primary');
  await g('step', 2.5);
  const l1 = await lift();
  check('one click moves the platform up continuously', l1.h > 4 && l1.v > 4 && l1.cmd === 1, JSON.stringify(l1));
  const deck = () => ev(() => window.__game.game.world.elevator.deckY());
  await g('pose', -7.09, -14.6, 0, -0.33, await deck());
  await g('step', 0.05);
  const stopLabel = await ev(() => window.__game.game.assembly.prompt.text);
  check('active button offers Stop', stopLabel === 'Click — Stop', stopLabel);
  await g('pose', -7.09, -14.6, 0, -0.33, await deck());
  await g('press', 'primary');
  await g('step', 3);
  const l2 = await lift();
  check('second click stops it', l2.v === 0 && l2.cmd === 0, JSON.stringify(l2));
  // holding a part: clicking DOWN must not attach/drop it
  await g('hold', 'fin');
  await g('step', 0.5);
  await g('pose', -6.71, -14.6, 0, -0.33, await deck());
  await g('step', 0.2);
  await g('press', 'primary');
  await g('step', 1.5);
  const l3 = await lift();
  const stillHeld = await ev(() => window.__game.game.life.heldUid !== null);
  check('clicking DOWN while holding a part moves the lift and keeps the part', l3.v < -1 && stillHeld, JSON.stringify({ ...l3, stillHeld }));
  await g('step', 15);
  const l4 = await lift();
  check('platform stops by itself at the bottom', l4.h === 0 && l4.v === 0, JSON.stringify(l4));

  // ---- riding: the player and a dropped part move exactly with the deck
  await g('sell', await ev(() => window.__game.game.life.heldUid));
  await g('pose', -7.6, -13.4, -1.2, -0.35, await deck());
  await g('step', 0.2);
  const ride = (dir, frames) => ev(([d, n]) => {
    const G = window.__game.game;
    const e = G.world.elevator;
    if (d) e.press(d);
    let worstPlayer = 0;
    let worstPart = 0;
    let minV = 0;
    let maxV = 0;
    for (let i = 0; i < n; i++) {
      window.__game.step(1 / 60);
      worstPlayer = Math.max(worstPlayer, Math.abs(G.player.position.y - e.deckY()));
      for (const b of G.life.physics.bodies.values()) {
        if (b.support === 'platform') worstPart = Math.max(worstPart, Math.abs(b.y - b.h - e.deckY()));
      }
      minV = Math.min(minV, e.motion.velocity);
      maxV = Math.max(maxV, e.motion.velocity);
    }
    return { worstPlayer, worstPart, h: e.height, minV, maxV };
  }, [dir, frames]);
  const up = await ride(1, 60 * 6);
  check('player rides up with zero lag', up.worstPlayer < 1e-6 && up.h > 20 && up.maxV > 5, JSON.stringify(up));
  // drop a part on the moving deck (facing the back rail, so it is over the deck)
  await g('pose', -7.6, -12.6, 0.35, -0.6, await deck());
  await g('hold', 'tank-kero-s');
  await g('step', 0.6);
  await g('press', 'interact');
  const carry = await ride(0, 60 * 3);
  const onDeck = await ev(() => [...window.__game.game.life.physics.bodies.values()].map((b) => b.support));
  check('dropped part lands on the moving platform and rides it', onDeck[0] === 'platform' && carry.worstPart < 1e-6, JSON.stringify({ onDeck, ...carry }));
  const down = await ride(-1, 60 * 14);
  const endState = await ev(() => {
    const G = window.__game.game;
    const b = [...G.life.physics.bodies.values()][0];
    return { support: b.support, bottom: b.y - b.h, deck: G.world.elevator.deckY(), feet: G.player.position.y };
  });
  check('player and part ride all the way down without falling through', down.worstPlayer < 1e-6 && down.worstPart < 1e-6 && down.h === 0 && endState.support === 'platform' && Math.abs(endState.bottom - endState.deck) < 1e-6, JSON.stringify({ ...down, ...endState }));
  await auditOk('after riding the lift');

  // ---- guardrails: a part shoved towards the back rail stays on the raised deck
  await g('lift', 20);
  await g('pose', -7.6, -13.4, -1.2, -0.35, await deck());
  await g('step', 0.1);
  const pushed = await ev(() => {
    const G = window.__game.game;
    const b = [...G.life.physics.bodies.values()][0];
    b.x = -7; b.z = -14; b.y = G.world.elevator.deckY() + b.h + 0.5; b.vz = -8; b.vx = -8; b.vy = 0; b.support = null;
    window.__game.step(3);
    return { support: b.support, x: b.x, z: b.z, bottom: b.y - b.h, deck: G.world.elevator.deckY() };
  });
  check('railings keep a shoved part on the raised deck', pushed.support === 'platform' && Math.abs(pushed.bottom - pushed.deck) < 1e-6, JSON.stringify(pushed));

  // ---- save / continue keeps the lift height and the part on it; a held part is kept
  await g('hold', 'nose-s');
  await g('step', 0.5);
  const reload = await ev(() => {
    const G = window.__game.game;
    G.save();
    G.continueGame();
    window.__game.timeScale(0);
    window.__game.step(3);
    const bodies = [...G.life.physics.bodies.values()].map((b) => ({ s: b.support, bottom: +(b.y - b.h).toFixed(3) }));
    return { lift: G.world.elevator.height, bodies, items: Object.keys(window.__game.store.state.items).length };
  });
  check('save + continue: lift loads parked, parts that were on the deck come down with it', reload.lift === 0 && reload.items === 2 && reload.bodies.every((b) => b.s === 'platform' && b.bottom === 0.28), JSON.stringify(reload));
  await auditOk('after save + continue');
} catch (e) {
  console.log('FAIL  script error: ' + (e?.message ?? e));
  failed++;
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
