import { test, expect, type Page } from '@playwright/test';
import { E2E_USER_SKIP_REASON, hasE2EUser } from '../auth-env';

const LOCALE = '/es';
const APP_PATHS = [
  '/dashboard',
  '/roadmap',
  '/applications',
  '/applications?view=breakdown',
  '/brand-boost',
  '/cover-letter',
  '/cv-roast',
  '/mock-interview',
  '/profile',
  '/resources',
  '/resume-builder',
  '/salary',
  '/self-mapping',
];

/**
 * Signed-in mobile layout (320px and 390px): no page scrolls sideways, and the
 * filters on /applications and /resources show a few quick options plus a
 * "Filtrar" bottom sheet instead of a horizontally scrolling strip.
 */

async function seedConsent(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem(
      'toptech-cookie-consent',
      JSON.stringify({ essential: true, analytics: false, preferences: false, timestamp: Date.now() }),
    );
  });
}

async function dismissTour(page: Page): Promise<void> {
  const skip = page.getByRole('button', { name: /no volver a mostrar/i });
  if (await skip.isVisible().catch(() => false)) await skip.click();
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

/** The phone filter row: quick options (tabs) and the sheet trigger, all inside the viewport. */
async function expectCompactFilters(page: Page, quickCount: number): Promise<void> {
  const tablist = page.getByRole('tablist', { name: /opciones de filtro/i });
  await expect(tablist).toBeVisible({ timeout: 30_000 });
  const tabs = tablist.getByRole('tab');
  await expect(tabs).toHaveCount(quickCount);
  const trigger = page.getByRole('button', { name: /^filtrar$/i });
  for (const control of [...(await tabs.all()), trigger]) {
    await expect(control).toBeInViewport({ ratio: 1 });
    const box = await control.boundingBox();
    expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(44);
  }
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 320, height: 568 },
]) {
  test.describe(`signed-in mobile @ ${viewport.width}px`, () => {
    test.skip(!hasE2EUser, E2E_USER_SKIP_REASON);
    test.use({ viewport });

    test.beforeEach(async ({ page, isMobile }) => {
      test.skip(!isMobile, 'Phone layout only');
      // First visits compile on demand on the dev server.
      test.setTimeout(90_000);
      await seedConsent(page);
    });

    for (const path of APP_PATHS) {
      test(`${path} has no horizontal overflow`, async ({ page }) => {
        await page.goto(`${LOCALE}${path}`);
        await expect(page.locator('main#main-content')).toBeVisible({ timeout: 30_000 });
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
        await expectNoHorizontalOverflow(page);
      });
    }

    test('applications filter: quick options plus a sheet with every status', async ({ page }) => {
      await page.goto(`${LOCALE}/applications`);
      await dismissTour(page);
      await expectCompactFilters(page, 3);
      await expect(page.getByRole('tab', { name: /^activas/i })).toBeVisible();
      await expect(page.getByRole('tab', { name: /^entrevistas/i })).toBeVisible();
      await expect(page.getByRole('tab', { name: /^todas/i })).toHaveAttribute('aria-selected', 'true');

      const trigger = page.getByRole('button', { name: /^filtrar$/i });
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await trigger.click();
      // The open sheet hides the page from assistive tech, so look past aria-hidden.
      await expect(page.getByRole('button', { name: /^filtrar$/i, includeHidden: true })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      const sheet = page.getByRole('dialog', { name: /filtrar candidaturas/i });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole('radio')).toHaveCount(9);
      await expect(sheet.getByRole('button', { name: /^cerrar$/i })).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();
      await expect(trigger).toBeFocused();

      await trigger.click();
      await sheet.getByText('Rechazadas', { exact: true }).click();
      await sheet.getByRole('button', { name: /^ver \d+ resultados?$/i }).click();
      await expect(sheet).toBeHidden();
      await expect(page.getByText('Filtro: Rechazadas')).toBeVisible();
      await expectNoHorizontalOverflow(page);

      await page.getByRole('button', { name: /quitar filtro/i }).click();
      await expect(page.getByRole('tab', { name: /^todas/i })).toHaveAttribute('aria-selected', 'true');
    });

    test('resources filter: quick options plus a sheet with every category', async ({ page }) => {
      await page.goto(`${LOCALE}/resources`);
      await dismissTour(page);
      await expectCompactFilters(page, 3);

      await page.getByRole('button', { name: /^filtrar$/i }).click();
      const sheet = page.getByRole('dialog', { name: /filtrar recursos/i });
      await expect(sheet.getByRole('radio')).toHaveCount(5);
      await sheet.getByText('Herramientas', { exact: true }).click();
      await sheet.getByRole('button', { name: /^ver \d+ resultados?$/i }).click();
      await expect(sheet).toBeHidden();
      await expect(page.getByText('Filtro: Herramientas')).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });
  });
}
