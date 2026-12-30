import { test, expect, type Page } from '@playwright/test';

/**
 * Public shell contracts from the public-pages QA pass: a branded, localized
 * 404 for unknown routes, one guest navigation on every inner public page, and a
 * distinct localized title for each auth page.
 */

async function navLinkNames(page: Page): Promise<string[]> {
  const header = page.locator('header nav');
  await expect(header.getByRole('link', { name: /^precios$/i })).toBeVisible({ timeout: 15_000 });
  return header
    .locator('a, button')
    .evaluateAll((els) =>
      els.map((el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim()).filter(Boolean),
    );
}

test.describe('not found', () => {
  for (const { path, lang, heading } of [
    { path: '/no-existe-xyz', lang: 'es', heading: /no encontramos esta página/i },
    { path: '/en/nope-page', lang: 'en', heading: /we could not find this page/i },
  ]) {
    test(`${path} renders the localized 404 with a way home`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(404);

      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      const home = page
        .getByRole('main')
        .getByRole('link', { name: lang === 'es' ? /volver al inicio/i : /back to home/i });
      await expect(home).toHaveAttribute('href', lang === 'es' ? '/' : '/en');
    });
  }
});

test.describe('guest navigation @ desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  // The landing's sections and CTA on every public page (the audit found two menus).
  test('every public page shows the landing navigation and its one CTA', async ({ page }) => {
    // Four page loads instead of the usual one.
    test.slow();
    await page.goto('/');
    const home = await navLinkNames(page);
    for (const name of [
      'Herramientas',
      'Cómo funciona',
      'Precios',
      'Recursos',
      'FAQ',
      'Entrar',
      'Analizar mi CV gratis',
      'Idioma: Español',
    ]) {
      expect(home).toContain(name);
    }
    // Herramientas is a link to the tools index, not the signed-in tools menu.
    await expect(page.locator('header nav').getByRole('link', { name: 'Herramientas' })).toHaveAttribute(
      'href',
      '/tools',
    );
    expect(home).not.toContain('Empezar');
    for (const path of ['/pricing', '/resources']) {
      await page.goto(path);
      expect(await navLinkNames(page), path).toEqual(home);
    }
  });
});

test.describe('auth page titles', () => {
  for (const { path, title } of [
    { path: '/auth/login', title: 'Iniciar sesión | TŌPTĒCH' },
    { path: '/auth/signup', title: 'Crear cuenta | TŌPTĒCH' },
    { path: '/auth/reset-password', title: 'Recuperar contraseña | TŌPTĒCH' },
    { path: '/en/auth/login', title: 'Log in | TŌPTĒCH' },
  ]) {
    test(`${path} has its own title`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveTitle(title);
    });
  }
});
