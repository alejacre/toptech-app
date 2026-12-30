import { test, expect, type Page } from '@playwright/test';

const LOCALE = '/es';
const TOOL_PATHS = ['/cv-roast', '/salary', '/mock-interview', '/cover-letter', '/brand-boost', '/resume-builder'];

/**
 * Mobile layout regression suite (320px and 375px).
 *
 * Guards the fixes from the mobile pass: no horizontal overflow on the landing
 * and guest tool pages, the mobile menu opens and closes, the hero CTA is
 * reachable, and the floating CTA yields the bottom slot to the cookie banner
 * until consent is given.
 */

async function seedConsent(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem(
      'toptech-cookie-consent',
      JSON.stringify({ essential: true, analytics: false, preferences: false, timestamp: Date.now() }),
    );
  });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

async function scrollToSection(page: Page, id: string): Promise<void> {
  const section = page.locator(`#${id}`);
  await section.scrollIntoViewIfNeeded();
  await expect(section).toBeVisible({ timeout: 10_000 });
}

for (const viewport of [
  { width: 375, height: 667 },
  { width: 320, height: 568 },
]) {
  test.describe(`mobile layout @ ${viewport.width}px`, () => {
    test.use({ viewport });

    test.beforeEach(async ({ page }) => {
      await seedConsent(page);
    });

    test('landing has no horizontal overflow across sections', async ({ page }) => {
      await page.goto(`${LOCALE}`);
      await expectNoHorizontalOverflow(page);

      for (const id of ['proof', 'how-it-works', 'pricing', 'faq']) {
        await scrollToSection(page, id);
        await expectNoHorizontalOverflow(page);
      }

      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expectNoHorizontalOverflow(page);
    });

    test('mobile menu opens and closes', async ({ page }) => {
      await page.goto(`${LOCALE}`);
      const toggle = page.getByRole('button', { name: /abrir menú/i });
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      const controls = await toggle.getAttribute('aria-controls');
      await toggle.click();
      const dialog = page.getByRole('dialog', { name: /^menú$/i });
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute('id', controls ?? 'missing aria-controls');
      await page.getByRole('button', { name: /cerrar menú/i }).click();
      await expect(dialog).toBeHidden();
    });

    test('mobile menu offers the same destinations as the desktop header', async ({ page }) => {
      await page.goto(`${LOCALE}/pricing`);
      await page.getByRole('button', { name: /abrir menú/i }).click();
      const dialog = page.getByRole('dialog', { name: /^menú$/i });

      for (const name of [/^cómo funciona$/i, /^precios$/i, /^faq$/i, /^analizar mi cv gratis/i, /^entrar$/i]) {
        await expect(dialog.getByRole('link', { name })).toBeVisible();
      }
      await expect(dialog.getByRole('link', { name: /^cv roast$/i })).toHaveCount(0);
      const languages = dialog.getByRole('group', { name: /idioma/i });
      await expect(languages.getByRole('button')).toHaveCount(4);
      await expect(languages.getByRole('button', { name: 'Español' })).toHaveAttribute('aria-current', 'true');
    });

    test('auth controls meet the 44px touch target', async ({ page }) => {
      await page.goto(`${LOCALE}/auth/login`);
      for (const control of [
        page.getByRole('button', { name: /google/i }),
        page.getByRole('button', { name: /^iniciar sesión$/i }),
        page.getByRole('link', { name: /olvidaste tu contraseña/i }),
      ]) {
        // Rounded: the card's entrance transform leaves sub-pixel heights.
        const box = await control.boundingBox();
        expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(44);
      }
    });

    test('hero CTA is in the viewport', async ({ page }) => {
      await page.goto(`${LOCALE}`);
      await expect(page.getByRole('link', { name: /analizar mi cv gratis/i }).first()).toBeInViewport();
    });

    for (const path of TOOL_PATHS) {
      test(`guest ${path} has no horizontal overflow`, async ({ page }) => {
        await page.goto(`${LOCALE}${path}`);
        await expect(page.locator('main')).toBeVisible({ timeout: 10_000 });
        await expectNoHorizontalOverflow(page);
      });
    }
  });
}

test.describe('floating CTA vs cookie banner @ 375px', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('floating CTA waits for cookie consent', async ({ page }) => {
    await page.goto(`${LOCALE}`);
    const acceptButton = page.getByRole('button', { name: /^aceptar$/i });
    await expect(acceptButton).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, 800));
    const floatingCta = page.getByRole('link', { name: /analizar mi cv gratis/i }).filter({
      has: page.locator('svg.lucide-arrow-right'),
    });
    await expect(page.locator('.fixed').filter({ has: floatingCta })).toHaveCount(0);

    await acceptButton.click();
    await expect(acceptButton).toBeHidden();
    await page.evaluate(() => window.scrollTo(0, 900));
    await expect(page.locator('.fixed').filter({ has: floatingCta }).first()).toBeVisible();

    // At the very bottom the footer must stay uncovered.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(page.locator('.fixed').filter({ has: floatingCta })).toHaveCount(0);
    await expect(page.locator('footer')).toBeInViewport();
  });
});
