import { test, expect } from '@playwright/test';

// Use Spanish locale for all tests
const LOCALE = '/es';

test.describe('Salary Insights Feature', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`${LOCALE}/salary`);
  });

  test('should show auth gate when not logged in', async ({ page }) => {
    // Unauthenticated users see the guest preview CTA
    await expect(page.locator('svg.lucide-user-plus').first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('guest-preview-cta')).toHaveCSS('opacity', '1');

    // Login and signup links should be present
    await expect(
      page.getByRole('link', { name: /iniciar sesión|login|entrar|ya tengo cuenta/i }).first(),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /registro|sign.?up|crea(r)? (tu )?cuenta/i }).first()).toBeVisible();
  });

  test('should load salary page without errors', async ({ page }) => {
    await expect(page.locator('body')).toBeVisible();
  });
});

test.describe('Salary - Mobile Responsive', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('should show auth gate on mobile', async ({ page }) => {
    await page.goto(`${LOCALE}/salary`);

    // Guest preview CTA should be visible on mobile too
    await expect(page.locator('svg.lucide-user-plus').first()).toBeVisible({ timeout: 10000 });
  });
});
