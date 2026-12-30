import { test, expect } from '@playwright/test';

const LOCALE = '/es';

/**
 * Guest-path coverage for Brand Boost (LinkedIn analysis).
 *
 * The authenticated flow (upload → AI → sanitized save → result) is covered by
 * the real-handler convex-test suite (tests/unit/convex/linkedinReviews-save.test.ts)
 * which runs the actual Convex validator. This spec exercises the page renders
 * correctly and the auth gate fires  -  matching the coverage level of
 * cv-roast.spec.ts and salary.spec.ts.
 */

test.describe('Brand Boost guest path', () => {
  test('guest sees the auth gate with login and signup links', async ({ page }) => {
    await page.goto(`${LOCALE}/brand-boost`);

    // Auth gate renders (user-plus icon is the signal for the gate component)
    await expect(page.locator('svg.lucide-user-plus').first()).toBeVisible({
      timeout: 10_000,
    });

    const loginLink = page.getByRole('link', { name: /iniciar sesión|login|entrar|ya tengo cuenta/i }).first();
    const signupLink = page.getByRole('link', { name: /registro|sign.?up|crea(r)? (tu )?cuenta/i }).first();

    await expect(loginLink).toBeVisible();
    await expect(signupLink).toBeVisible();

    // Links point somewhere real
    await expect(loginLink).toHaveAttribute('href', /auth|login|sign/i);
  });

  test('clicking login from auth gate lands on the login page', async ({ page }) => {
    await page.goto(`${LOCALE}/brand-boost`);

    const loginLink = page.getByRole('link', { name: /iniciar sesión|login|entrar|ya tengo cuenta/i }).first();
    await loginLink.click();
    await page.waitForURL(/\/auth\/login/, { timeout: 10_000 });

    const passwordField = page.getByLabel('Contraseña', { exact: true });
    await expect(passwordField).toBeVisible();
    await expect(passwordField).toHaveAttribute('type', 'password');
  });

  test('page title and heading render correctly', async ({ page }) => {
    await page.goto(`${LOCALE}/brand-boost`);

    // The main heading includes "LinkedIn" or "Brand" or "7 segundos" in some form
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toBeVisible({ timeout: 10_000 });
  });
});

test.describe('Brand Boost guest path  -  mobile', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('auth gate renders on mobile viewport', async ({ page }) => {
    await page.goto(`${LOCALE}/brand-boost`);

    const signupLink = page.getByRole('link', { name: /registro|sign.?up|crea(r)? (tu )?cuenta/i }).first();
    await expect(signupLink).toBeVisible({ timeout: 10_000 });

    // Click lands somewhere (not a dead link)
    const before = page.url();
    await signupLink.click();
    await page.waitForURL((url) => url.toString() !== before, { timeout: 10_000 });
  });
});
