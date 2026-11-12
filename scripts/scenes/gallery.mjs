// Model gallery (run with Q=gallery): every kit model under neutral light.
export default async ({ shot, page }) => {
  await page.waitForTimeout(1500);
  await shot('g01-gallery');
};
