import { test, expect } from '@playwright/test';

const LOCALE = '/es';

test.describe('Skip to content', () => {
  test('first Tab focuses the skip link and activating it moves focus to main', async ({ page, browserName }) => {
    await page.goto(`${LOCALE}/pricing`, { waitUntil: 'domcontentloaded' });

    // WebKit mirrors Safari: plain Tab skips links unless Option is held.
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
    const skipLink = page.getByRole('link', { name: /saltar al contenido principal/i });
    await expect(skipLink).toBeFocused();

    await page.keyboard.press('Enter');
    // Focus landing on the landmark is the contract. WebKit does not always
    // reflect the fragment in the address bar, so the hash is not asserted.
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.id ?? ''), { timeout: 5000 })
      .toBe('main-content');
  });
});

test.describe('Resource detail @ mobile', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the sticky bar back control is one link named after its destination', async ({ page }) => {
    await page.goto(`${LOCALE}/resources`);
    const firstResource = page.locator('section:visible a[href*="/resources/"]').first();
    await expect(firstResource).toBeVisible({ timeout: 15_000 });
    await firstResource.click();
    await expect(page).toHaveURL(/\/resources\/[^/]+$/);

    // Two "Volver a recursos" links: the inline one above the header and the
    // icon-only one in the mobile sticky bar. Neither may wrap a button.
    const back = page.getByRole('link', { name: 'Volver a recursos', exact: true });
    await expect(back).toHaveCount(2);
    await expect(back.last()).toBeVisible();
    await expect(back.last().locator('button')).toHaveCount(0);
  });
});
