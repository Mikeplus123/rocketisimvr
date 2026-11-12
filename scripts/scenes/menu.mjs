export default async ({ g, ev, shot, page }) => {
  await page.waitForTimeout(1500);
  await shot('s01-menu');
  await page.click('text=Story');
  await shot('s02-menu-story');
  await g('start', 'normal');
  await g('step', 3);
  await shot('s03-story-start');
};
