import { expect, test } from '@playwright/test';

for (const width of [320, 768, 1280]) {
  test(`dashboard fits a ${width}px viewport`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    const header = page
      .getByRole('banner')
      .filter({ has: page.getByTestId('connect-wallet-button') });
    await expect(header).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    await testInfo.attach(`dashboard-${width}px`, {
      body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
      contentType: 'image/png',
    });

    await expect(header).toHaveCSS('flex-direction', width === 320 ? 'column' : 'row');
    await header.getByTestId('connect-wallet-button').scrollIntoViewIfNeeded();
    await expect(header.getByTestId('connect-wallet-button')).toBeInViewport({ ratio: 1 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
