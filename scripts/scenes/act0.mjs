// Act 0 behaviour: radio -> flashlight -> keycard -> gate -> facility.
export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  await g('skipWake');
  await g('step', 0.2);
  const st = () => g('story');
  const look = async (x, z, tx, ty, tz) => {
    const yaw = Math.atan2(-(tx - x), -(tz - z));
    const pitch = Math.atan2(ty - 1.72, Math.hypot(tx - x, tz - z));
    await g('pose', x, z, yaw, pitch);
    await g('step', 0.2);
  };
  await look(7.9, 12.9, 7.9, 0.05, 11.6);
  await g('press', 'interact'); await g('step', 0.1);
  await look(7.4, 7.6, 6.6, 0.05, 6.4);
  await g('press', 'interact'); await g('step', 0.1);
  await look(7.0, 8.4, 5.45, 1.22, 7.95);
  await g('press', 'interact'); await g('step', 0.1);
  let s = await st();
  console.log('flags', JSON.stringify(s.flags), 'taken', s.taken.join(','));
  await look(5.8, -145.0, 5.8, 1.3, -147.38);
  await g('press', 'interact'); await g('step', 4);
  s = await st();
  console.log('gateOpen', s.flags.gateOpen);
  await g('pose', 0, -150.5, 0, 0);
  await g('holdKey', 'forward', true);
  await g('step', 1.5);
  await g('holdKey', 'forward', false);
  await page.waitForTimeout(1500);
  await g('step', 0.5);
  s = await st();
  console.log('location', s.location, 'time left', s.timeLeft.toFixed(0));
  await shot('f08-facility-enter');
};
