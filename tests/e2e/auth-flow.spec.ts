import { test, expect } from '@playwright/test';

// Use Spanish locale for all tests
const LOCALE = '/es';

test.describe('Authentication Flow', () => {
  test('should redirect admin dashboard to auth login', async ({ page }) => {
    await page.goto(`${LOCALE}/admin/login`);

    // Unauthenticated users get redirected to /auth/login?from=admin
    await page.waitForURL(/\/auth\/login/, { timeout: 10000 });
    expect(page.url()).toContain('from=admin');
  });

  test('should show auth login form when redirected from admin', async ({ page }) => {
    await page.goto(`${LOCALE}/auth/login?from=admin`);

    // Check for email and password inputs on the auth login page
    await expect(page.getByLabel('Email', { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(page.getByLabel('Contraseña', { exact: true })).toBeVisible();
  });

  test('should have password field as password type', async ({ page }) => {
    await page.goto(`${LOCALE}/auth/login?from=admin`);

    const passwordInput = page.getByLabel('Contraseña', { exact: true });
    await expect(passwordInput).toHaveAttribute('type', 'password');
  });
});

// /es/auth used to answer 404; the real pages are /auth/login and /auth/signup.
test.describe('/auth alias', () => {
  for (const { from, to } of [
    { from: '/es/auth?redirect=%2Fsalary', to: /^\/auth\/login\?redirect=%2Fsalary$/ },
    { from: '/auth', to: /^\/auth\/login$/ },
    { from: '/en/auth?from=admin', to: /^\/en\/auth\/login\?from=admin$/ },
  ]) {
    test(`${from} opens the login page in its locale with its query`, async ({ page }) => {
      const response = await page.goto(from);
      expect(response?.status()).toBe(200);
      const url = new URL(page.url());
      expect(`${url.pathname}${url.search}`).toMatch(to);
      await expect(page.locator('#auth-email')).toBeVisible();
    });
  }
});

test.describe('Login with wrong credentials', () => {
  // An unknown address and a wrong password must read the same, so the form
  // never tells whether an email has an account.
  test('says the email or password is wrong and links to password recovery', async ({ page }) => {
    await page.goto('/auth/login');
    await page.locator('#auth-email').fill(`nobody-${Date.now()}@toptech.test`);
    await page.locator('#auth-password').fill('definitely-wrong-password');
    await page.getByRole('button', { name: /^iniciar sesión$/i }).click();

    const alert = page.getByRole('main').getByRole('alert');
    await expect(alert).toContainText('Email o contraseña incorrectos', { timeout: 30_000 });
    await expect(alert).not.toContainText('Error al iniciar sesión');
    await expect(alert.getByRole('link', { name: 'Recuperar contraseña' })).toHaveAttribute(
      'href',
      '/auth/reset-password',
    );
  });
});

test.describe('Auth Gate', () => {
  test('should show login prompt on protected pages', async ({ page }) => {
    await page.goto(`${LOCALE}/cv-roast`);

    // Auth gate shows a signup/login CTA (guest preview for feature pages)
    await expect(page.locator('svg.lucide-user-plus').first()).toBeVisible({ timeout: 10000 });
    await expect(
      page.getByRole('link', { name: /iniciar sesión|login|entrar|ya tengo cuenta/i }).first(),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /registro|sign.?up|crea(r)? (tu )?cuenta/i }).first()).toBeVisible();
  });

  test('should protect onboarding for anonymous visitors', async ({ page }) => {
    await page.goto(`${LOCALE}/onboarding`);

    await expect(page.getByRole('heading', { name: 'Inicia sesión para continuar' })).toBeVisible({ timeout: 10000 });
    await expect(
      page.getByRole('link', { name: /iniciar sesión|login|entrar|ya tengo cuenta/i }).first(),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /registro|sign.?up|crea(r)? (tu )?cuenta/i }).first()).toBeVisible();
  });

  test('should redirect anonymous roadmap visitors to the landing page', async ({ page }) => {
    await page.goto(`${LOCALE}/roadmap`, { waitUntil: 'domcontentloaded' });

    await expect(page).toHaveURL(/localhost:\d+\/?$/);
    await expect(page.getByRole('link', { name: /analizar mi cv gratis/i }).first()).toBeVisible();
  });
});

test.describe('Navigation', () => {
  test('should navigate between main pages', async ({ page }) => {
    test.setTimeout(60_000);
    // Landing page loads
    await page.goto(`${LOCALE}`, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/(es)?$/);

    // Feature pages load (may show auth gate)
    await page.goto(`${LOCALE}/cv-roast`, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/cv-roast/);

    await page.goto(`${LOCALE}/salary`, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/salary/);
  });

  test('should have navbar on landing page', async ({ page }) => {
    await page.goto(`${LOCALE}`);
    await expect(page.locator('nav, header').first()).toBeVisible({ timeout: 10000 });
  });
});

test.describe('Footer', () => {
  test('should display footer on landing page', async ({ page }) => {
    await page.goto(`${LOCALE}`);
    await expect(page.locator('footer')).toBeVisible();
  });

  test('should have privacy link in footer', async ({ page }) => {
    await page.goto(`${LOCALE}`);

    const privacyLink = page
      .locator('footer')
      .getByRole('link', { name: /privacidad|privacy/i })
      .first();
    await expect(privacyLink).toBeVisible();
  });
});

test.describe('Auth redirect intent', () => {
  test('login link on a protected tool carries the current path as redirect', async ({ page }) => {
    await page.goto(`${LOCALE}/cv-roast`);

    const loginLink = page.getByRole('link', { name: /iniciar sesión|login|entrar|ya tengo cuenta/i }).first();
    await expect(loginLink).toBeVisible({ timeout: 10000 });
    const href = await loginLink.getAttribute('href');
    expect(href).toContain('/auth/login');
    expect(href).toContain('redirect=%2Fcv-roast');
  });

  test('hero CTA keeps the active locale prefix', async ({ page }) => {
    await page.goto('/fr', { waitUntil: 'domcontentloaded' });

    const cta = page.getByRole('link', { name: /analyser mon cv|analyze my cv|analizar mi cv/i }).first();
    await expect(cta).toBeVisible({ timeout: 10000 });
    const href = await cta.getAttribute('href');
    expect(href).toMatch(/^\/fr\//);
  });
});
