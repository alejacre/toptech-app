import { test as setup, expect } from '@playwright/test';
import { AUTH_STATE_PATH, E2E_USER_EMAIL, E2E_USER_PASSWORD, E2E_USER_SKIP_REASON, hasE2EUser } from './auth-env';

/**
 * Signs the tester account in through the real /auth/login UI once and saves
 * the resulting storageState (Convex Auth cookies + localStorage) for every
 * authenticated project. Sign-up is never exercised here: it sends an OTP
 * email, so the account must already exist on the dev deployment.
 */
setup('authenticate tester account', async ({ page }) => {
  setup.skip(!hasE2EUser, E2E_USER_SKIP_REASON);

  await page.goto('/es/auth/login');

  await page.locator('#auth-email').fill(E2E_USER_EMAIL);
  await page.locator('#auth-password').fill(E2E_USER_PASSWORD);
  await page.getByRole('button', { name: /^iniciar sesión$/i }).click();

  // AuthPageShell routes by onboarding state once the session resolves.
  await page.waitForURL(/\/(roadmap|onboarding|job-search)(\?|$)/, { timeout: 30_000 });
  // Wait for the authenticated shell so the token exchange has settled before
  // the state is captured.
  await expect(page.locator('main#main-content')).toBeVisible({ timeout: 15_000 });

  await page.context().storageState({ path: AUTH_STATE_PATH });
});
