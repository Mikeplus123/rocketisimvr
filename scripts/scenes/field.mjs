// Act 0 field screenshots.
export default async ({ g, ev, shot, page }) => {
  await g('start', 'normal');
  await g('step', 1.0);
  await shot('f01-wake-sky');
  await g('step', 5);
  await shot('f02-up-car');
  // pick up the flashlight and look at the car
  await g('storyFlag', 'flashlight');
  await g('storyFlag', 'radio');
  await g('flashlightOn', true);
  await g('pose', 8.8, 10.5, 0.9, -0.12);
  await g('step', 0.5);
  await shot('f03-car-flashlight');
  // the sparking line on the road
  await g('pose', 3.5, -24, 0.35, -0.1);
  await g('step', 3);
  await shot('f04-powerlines');
  // satellite fragment
  await g('pose', 18, -44, -0.64, -0.3);
  await g('step', 0.4);
  await shot('f05-satellite');
  // look at the aurora from the road
  await g('pose', 0, -80, 0.2, 0.55);
  await g('step', 0.4);
  await shot('f06-aurora');
  // the gate
  await g('pose', 1, -132, 0, 0.05);
  await g('step', 0.4);
  await shot('f07-gate');
  console.log(JSON.stringify(await g('fps')));
};
