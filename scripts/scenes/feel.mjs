// Movement verification (playtest-fix phase 2): camera height over 4 s of walking and 4 s of sprinting,
// measured by the CameraRig's own recorder. Expect ~0.012 m / ~0.025 m peak to peak and roll exactly 0.
export default async ({ g, ev }) => {
  await g('start', 'sandbox');
  const run = async (name, sprint) => {
    await g('pose', 1.5, 40, 0);
    await g('holdKey', 'forward', true);
    if (sprint) await g('holdKey', 'sprint', true);
    const t0 = await ev(() => window.__game.game.player.speed);
    // time to full speed
    let tFull = 0;
    for (let i = 0; i < 60; i++) { await g('step', 1 / 60); tFull += 1 / 60; if (await ev((s) => window.__game.game.player.speed >= s, sprint ? 5.4 : 3.15)) break; }
    await g('step', 0.6);
    await ev(() => window.__game.game.player.rig.record(true));
    await g('step', 4);
    const rec = await ev(() => window.__game.game.player.rig.record(false));
    await g('holdKey', 'forward', false);
    await g('holdKey', 'sprint', false);
    let tStop = 0;
    for (let i = 0; i < 60; i++) { await g('step', 1 / 60); tStop += 1 / 60; if (await ev(() => window.__game.game.player.speed < 0.02)) break; }
    const ys = rec.map((r) => r.y);
    const roll = Math.max(...rec.map((r) => Math.abs(r.roll)));
    const sp = rec.reduce((a, r) => a + r.speed, 0) / rec.length;
    console.log(`${name}: samples ${rec.length}  speed ${sp.toFixed(2)} m/s  height min ${Math.min(...ys).toFixed(4)} max ${Math.max(...ys).toFixed(4)}  peak-to-peak ${(Math.max(...ys) - Math.min(...ys)).toFixed(4)} m  max |roll| ${roll}  to full speed ${tFull.toFixed(2)} s  to stop ${tStop.toFixed(2)} s (from ${t0})`);
    await g('step', 0.5);
    console.log(`  settled offset after stop: ${(await ev(() => window.__game.game.player.rig.bobY)).toFixed(5)}`);
  };
  await run('WALK', false);
  await run('SPRINT', true);
};
