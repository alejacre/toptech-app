import { test, expect, type Page } from '@playwright/test';
import { E2E_USER_EMAIL, E2E_USER_SKIP_REASON, hasE2EUser } from '../auth-env';

const LOCALE = '/es';

/**
 * Authenticated smoke suite. Runs only in the *-auth Playwright projects, which
 * load the storageState produced by auth.setup.ts. No spec here triggers an AI
 * job: the OpenAI provider is real on the dev deployment.
 */

/** Guest gate / guest preview must never render for a signed-in user. */
async function expectNoGuestGate(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: /inicia sesión para continuar/i })).toHaveCount(0);
  await expect(page.locator('svg.lucide-user-plus')).toHaveCount(0);
}

/** Opens the home and waits for the authenticated (app) shell. */
async function gotoHomeShell(page: Page): Promise<void> {
  await page.goto(`${LOCALE}/job-search`);

  // A tester without a completed profile is sent to onboarding; both live
  // inside the authenticated (app) shell.
  await expect(page).toHaveURL(/\/(job-search|onboarding)(\?|$)/, { timeout: 15_000 });
  await expect(page.locator('main#main-content')).toBeVisible({ timeout: 15_000 });
}

test.describe('Authenticated tools', () => {
  test.skip(!hasE2EUser, E2E_USER_SKIP_REASON);

  test('home renders the authenticated shell and the mobile menu drawer', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'The menu drawer replaces the sidebar on the mobile layout only');
    await gotoHomeShell(page);

    await page.getByRole('button', { name: /abrir menú/i }).click();
    const drawer = page.getByRole('dialog');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('link', { name: /mi cv/i })).toBeVisible();
    await expect(drawer.getByRole('button', { name: /cerrar sesión/i })).toBeVisible();
  });

  test('home renders the authenticated shell and the user menu', async ({ page, isMobile }) => {
    test.skip(isMobile, 'The sidebar user menu is desktop-only; the mobile drawer has its own test');
    await gotoHomeShell(page);

    const sidebar = page.locator('aside');
    await expect(sidebar.getByRole('link', { name: /^tu búsqueda$/i })).toBeVisible();
    await sidebar.locator('button[aria-haspopup="menu"]').click();
    const menu = page.getByRole('menu');
    await expect(menu).toContainText(E2E_USER_EMAIL);
    await expect(menu.getByRole('menuitem', { name: /mi perfil/i })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /cerrar sesión/i })).toBeVisible();
  });

  test('profile lists its sections and personal details show the account email', async ({ page }) => {
    await page.goto(`${LOCALE}/profile`);

    await expect(page.getByRole('heading', { name: /^tu perfil$/i })).toBeVisible({ timeout: 15_000 });
    const sections = page.getByRole('navigation', { name: /secciones del perfil/i });
    await expect(sections.getByRole('link')).toHaveCount(6);
    await sections.getByRole('link', { name: /datos personales/i }).click();

    await expect(page).toHaveURL(/\/profile\/personal$/);
    await expect(page.locator('#profile-email')).toHaveValue(E2E_USER_EMAIL, { timeout: 15_000 });
  });

  test('resume builder shows the documents workspace instead of the auth gate', async ({ page }) => {
    await page.goto(`${LOCALE}/resume-builder`);

    // ResumeStart renders in both the empty state and next to the list.
    await expect(page.getByRole('heading', { name: /tienes ya un cv/i })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('tab', { name: /subir archivo/i })).toBeVisible();

    // The "Mis documentos" list shows exactly when the tester has documents, and
    // each document is one card link to its editor.
    const hasDocuments = (await page.getByRole('heading', { name: /^mis documentos$/i }).count()) > 0;
    await expect(page.locator('a[href*="/resume-builder/"]').first()).toBeVisible({ visible: hasDocuments });
    await expectNoGuestGate(page);
  });

  // A tester with a free use left gets the upload step; one who spent it gets
  // the plan gate. Both are the signed-in tool, never the guest preview; the
  // test that does not match the account's quota today skips.
  async function openCvRoast(page: Page) {
    await page.goto(`${LOCALE}/cv-roast`);
    const upload = page.getByText(/^subir cv$/i);
    const planGate = page.getByText('Has agotado tus usos gratuitos', { exact: false });
    await expect(upload.or(planGate)).toBeVisible({ timeout: 15_000 });
    return { upload, planGate };
  }

  test('cv roast shows the upload step instead of the guest preview', async ({ page }) => {
    const { planGate } = await openCvRoast(page);
    test.skip(await planGate.isVisible(), 'The tester has spent its free CV Roast');

    await expect(page.getByText(/^subir cv$/i)).toBeVisible();
    await expect(page.locator('input#cv-upload[type="file"]')).toBeAttached();
    await expectNoGuestGate(page);
  });

  test('cv roast shows the plan gate, not the guest preview, once the free use is spent', async ({ page }) => {
    const { upload } = await openCvRoast(page);
    test.skip(await upload.isVisible(), 'The tester still has its free CV Roast');

    await expect(page.getByRole('heading', { name: 'Herramienta Pro' })).toBeVisible();
    await expect(page.locator('main').getByRole('link', { name: 'Ver planes', exact: true })).toHaveAttribute(
      'href',
      /\/pricing$/,
    );
    await expectNoGuestGate(page);
  });

  for (const path of ['dashboard', 'roadmap']) {
    test(`legacy /${path} redirects to the job search home`, async ({ page }) => {
      await page.goto(`${LOCALE}/${path}`, { waitUntil: 'domcontentloaded' });

      await expect(page).toHaveURL(/\/(job-search|onboarding)(\?|$)/, { timeout: 15_000 });
      await expect(page.locator('main#main-content')).toBeVisible({ timeout: 15_000 });
    });
  }
});
