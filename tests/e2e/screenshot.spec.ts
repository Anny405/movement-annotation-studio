import { expect, test } from '@playwright/test';
test('@screenshot docs screenshot (synthetic sample only)', async ({ page }, info) => {
  test.skip(info.project.name !== 'chrome' || !process.env.MAS_SCREENSHOT, 'only on demand');
  await page.goto('/');
  await page.getByTestId('open-sample-project').click();
  await expect(page.getByTestId('frame-badge')).toContainText('EXACT');
  await page.getByTestId('marker-R_IC-14').dispatchEvent('mousedown');
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'docs/images/studio-sample.png' });
});
