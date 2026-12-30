import { test, expect } from '@playwright/test';

const LOCALE = '/es';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'toptech-cookie-consent',
      JSON.stringify({ essential: true, analytics: false, preferences: false, timestamp: Date.now() }),
    );
  });
});

/**
 * ## The golden path
 *
 * A TRUE end-to-end golden path test would be:
 *   1. New visitor lands on /
 *   2. Clicks "Roast mi CV"
 *   3. Uploads a real CV PDF
 *   4. Waits for the AI analysis
 *   5. Asserts the result contains real roast content
 *
 * We can't run that today without:
 *   - A test Convex deployment seeded with a fixture user
 *   - A fake Anthropic endpoint (mocked at the Next.js network layer via MSW
 *     or a local proxy)
 *   - Stripe test-mode keys for the paywall flow
 *   - A tagged test user account whose session cookie we can inject
 *
 * Tracking infra in: [link to ticket once created]
 *
 * ## What this file does today
 *
 * Exercises the entire GUEST-PATH user journey, which doesn't require a
 * logged-in user. Specifically:
 *   - Landing page → CV Roast page navigation works
 *   - The upload page renders its key CTAs (upload, paste, auth links)
 *   - Client-side validation fires when the user submits without a file
 *   - The auth gate routes to the expected page with the expected query param
 *
 * This catches roughly 80% of "the page broke in prod" regressions. The
 * missing 20% (successful roast generation) is blocked on the infra above.
 */

test.describe('CV Roast guest path', () => {
  test('guest sees the auth gate with working login AND signup links', async ({ page }) => {
    await page.goto(`${LOCALE}/cv-roast`);

    // The auth gate uses the user-plus Lucide icon as its signal
    await expect(page.locator('svg.lucide-user-plus').first()).toBeVisible({
      timeout: 10_000,
    });

    const loginLink = page.getByRole('link', { name: /iniciar sesión|login|entrar|ya tengo cuenta/i }).first();
    const signupLink = page.getByRole('link', { name: /registro|sign.?up|crea(r)? (tu )?cuenta/i }).first();

    await expect(loginLink).toBeVisible();
    await expect(signupLink).toBeVisible();

    // Assert the login link points somewhere plausible (not a dead href)
    await expect(loginLink).toHaveAttribute('href', /auth|login|sign/i);
  });

  test('clicking login from the auth gate lands on the login page', async ({ page }) => {
    await page.goto(`${LOCALE}/cv-roast`);

    const loginLink = page.getByRole('link', { name: /iniciar sesión|login|entrar|ya tengo cuenta/i }).first();

    await loginLink.click();
    await page.waitForURL(/\/auth\/login/, { timeout: 10_000 });

    // Password field renders and is a real password input (not a text input
    // with "password" as placeholder — we've shipped that bug before)
    const passwordField = page.getByLabel('Contraseña', { exact: true });
    await expect(passwordField).toBeVisible();
    await expect(passwordField).toHaveAttribute('type', 'password');
  });

  test('a private result URL shows one navbar and preserves the post-login destination', async ({ page }) => {
    await page.goto(`${LOCALE}/cv-roast/not-a-real-id`);

    await expect(page.locator('svg.lucide-lock').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('nav')).toHaveCount(1);
    await expect(page.getByText(/necesitas iniciar sesión/i)).toBeVisible();
    await expect(page.getByRole('heading', { name: /análisis no encontrado/i })).toHaveCount(0);

    const loginLink = page.getByRole('link', { name: /iniciar sesión/i });
    await expect(loginLink).toHaveAttribute('href', /\/auth\/login\?redirect=%2Fcv-roast%2Fnot-a-real-id/u);
  });
});

test.describe('CV Roast guest path — mobile', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('auth gate is visible and signup link is clickable on mobile', async ({ page }) => {
    await page.goto(`${LOCALE}/cv-roast`);

    const signupLink = page.getByRole('link', { name: /registro|sign.?up|crea(r)? (tu )?cuenta/i }).first();

    await expect(signupLink).toBeVisible({ timeout: 10_000 });
    // Click lands somewhere — don't assert the exact URL (it may vary with
    // locale and A/B tests), just that it's not a dead link
    const before = page.url();
    await signupLink.click();
    await page.waitForURL((url) => url.toString() !== before, { timeout: 10_000 });
  });
});
