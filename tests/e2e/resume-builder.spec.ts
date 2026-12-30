import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'toptech-cookie-consent',
      JSON.stringify({ essential: true, analytics: false, preferences: false, timestamp: Date.now() }),
    );
  });
});

/**
 * Guest path for "Mi CV": anyone can start a CV from zero without an account;
 * the draft stays in the browser and the first AI step asks for a free
 * account. Reading an existing CV needs the AI, so it asks for one up front.
 * Document creation and AI extraction need a signed-in fixture user, which the
 * e2e suite does not have yet (see cv-roast.spec.ts).
 */
test.describe('Resume builder guest path', () => {
  test('renders the Spanish start screen with both paths', async ({ page }) => {
    await page.goto('/es/resume-builder');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mi CV', { timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Empezar de cero' })).toBeVisible();
    const signup = page.getByRole('link', { name: /crear cuenta gratis/i }).first();
    await expect(signup).toHaveAttribute('href', /signup\?redirect=%2Fresume-builder/u);
  });

  test('renders the English page with English copy', async ({ page }) => {
    await page.goto('/en/resume-builder');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('My CV', { timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Start from zero' })).toBeVisible();
  });

  test('starts a CV from zero without an account and keeps the answers in the browser', async ({ page }) => {
    test.setTimeout(90_000);
    // Phone width: the live page sits behind the "Ver mi CV" toggle.
    await page.setViewportSize({ width: 393, height: 851 });
    await page.goto('/es/resume-builder');
    await page.getByLabel('Puesto objetivo').fill('Analista de datos');
    await page.getByRole('button', { name: 'Empezar de cero' }).click();
    // First visit compiles the route in dev; a production build is instant.
    await expect(page).toHaveURL(/\/resume-builder\/new/u, { timeout: 30_000 });
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/lo básico/i);
    await page.getByLabel('Nombre y apellidos').fill('Prueba Invitada');

    // The live page shows the answer as it is typed.
    await page.getByRole('button', { name: 'Ver mi CV' }).click();
    await expect(page.getByRole('img', { name: /vista previa/i })).toContainText('Prueba Invitada');

    await page.reload();
    await expect(page.getByLabel('Nombre y apellidos')).toHaveValue('Prueba Invitada', { timeout: 10_000 });

    // The AI step asks for an account and comes back here afterwards.
    await page.getByRole('button', { name: 'Siguiente' }).click();
    await page.getByLabel('Puesto', { exact: true }).fill('Becario');
    await page.getByLabel('¿Qué hacías en un día normal?').fill('Preparaba los informes semanales');
    await expect(page.getByText(/crea tu cuenta gratis/i)).toBeVisible();
    await expect(page.getByRole('link', { name: /crear cuenta gratis/i }).first()).toHaveAttribute(
      'href',
      /signup\?redirect=%2Fresume-builder%2Fnew/u,
    );
  });

  test('a document URL for a guest shows the unauthorized state, not a crash', async ({ page }) => {
    await page.goto('/es/resume-builder/not-a-real-id');
    // The parent app shell owns the single navbar; the state only renders content.
    await expect(page.locator('svg.lucide-lock').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('nav')).toHaveCount(1);
    const loginLink = page.getByRole('link', { name: /iniciar sesión/i });
    await expect(loginLink).toHaveAttribute('href', /\/auth\/login\?redirect=%2Fresume-builder%2Fnot-a-real-id/u);
  });
});
