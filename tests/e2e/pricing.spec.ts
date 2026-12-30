import { test, expect } from '@playwright/test';

const LOCALE = '/es';

test.describe('Pricing', () => {
  test('landing pricing shows Free and Pro, with no billing toggle and no coaching', async ({ page }) => {
    await page.goto(`${LOCALE}#pricing`, { waitUntil: 'domcontentloaded' });

    const section = page.locator('#pricing');
    await section.scrollIntoViewIfNeeded();
    // Spanish convention: amount, (no-break) space, symbol.
    await expect(section.getByText(/^150\s€$/)).toBeVisible({ timeout: 10000 });
    await expect(section.getByText(/^500\s€$/)).toHaveCount(0);
    await expect(section.getByText(/Elite|Sesión extra|120\s€/)).toHaveCount(0);
    await expect(section.getByRole('link', { name: 'Ver comparativa completa' })).toHaveAttribute('href', /\/pricing$/);
    await expect(section.getByRole('button', { name: /trimestral|mensual/i })).toHaveCount(0);
    await expect(section.getByText(/€55|€1500/)).toHaveCount(0);
  });

  test('/pricing recommends Pro and sells no session or Elite', async ({ page }) => {
    await page.goto(`${LOCALE}/pricing`, { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('Recomendado')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(/más popular/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Empezar Pro' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Empezar Elite' })).toHaveCount(0);
    await expect(page.getByText(/Sesión extra de 1 h con Laura/)).toHaveCount(0);
    await expect(page.getByText(/^500\s€$/)).toHaveCount(0);
    await expect(page.getByText(/€\d/)).toHaveCount(0);
    await expect(page.getByText(/1 usos/)).toHaveCount(0);
  });

  test('a guest who picks Pro from a campaign link logs in (or signs up) and keeps the code for checkout', async ({
    page,
  }) => {
    await page.goto(`${LOCALE}/pricing?plan=pro&promo=CYBER99&utm_source=newsletter`, {
      waitUntil: 'domcontentloaded',
    });

    // The CTA only navigates once hydrated: retry the click until the URL changes.
    await expect(async () => {
      await page.getByRole('button', { name: 'Empezar Pro' }).click();
      await expect(page).toHaveURL(/\/auth\/login\?redirect=/, { timeout: 2000 });
    }).toPass({ timeout: 20000 });

    const resume = '/pricing?plan=pro&checkout=1&promo=CYBER99&utm_source=newsletter';
    expect(new URL(page.url()).searchParams.get('redirect')).toBe(resume);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Paso 1 de 2: entra en tu cuenta');
    // Recipients without an account sign up from here and keep the same way back to checkout.
    const signup = page.getByRole('link', { name: 'Regístrate' });
    expect(new URL((await signup.getAttribute('href'))!, 'https://x.invalid').searchParams.get('redirect')).toBe(
      resume,
    );
  });

  test('the retired offer page redirects to the Pro plan, keeping the campaign', async ({ page }) => {
    await page.goto('/oferta?utm_source=newsletter', { waitUntil: 'domcontentloaded' });

    await expect(page).toHaveURL(/\/pricing\?/);
    const params = new URL(page.url()).searchParams;
    expect(params.get('plan')).toBe('pro');
    expect(params.get('utm_source')).toBe('newsletter');
    await expect(page.getByRole('button', { name: 'Empezar Pro' })).toBeVisible({ timeout: 10000 });
  });

  test('an old offer link with another plan still lands on the Pro plan, with one plan param', async ({ page }) => {
    await page.goto('/oferta?plan=elite&utm_source=newsletter', { waitUntil: 'domcontentloaded' });

    await expect(page).toHaveURL(/\/pricing\?/);
    const params = new URL(page.url()).searchParams;
    expect(params.getAll('plan')).toEqual(['pro']);
    expect(params.get('utm_source')).toBe('newsletter');
  });

  test('hero anchors the price on Pro after the free start', async ({ page }) => {
    await page.goto(LOCALE, { waitUntil: 'domcontentloaded' });
    const hero = page.locator('#hero');
    await expect(hero.getByText(/Gratis, sin tarjeta/)).toBeVisible({ timeout: 10000 });
    await expect(hero.getByRole('link', { name: /Pro: 150\s€ \/ 3 meses, pago único/ })).toHaveAttribute(
      'href',
      '#pricing',
    );
  });
});
