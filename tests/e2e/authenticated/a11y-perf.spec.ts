import { createRequire } from 'node:module';
import { test, expect, type Page } from '@playwright/test';
import { E2E_USER_SKIP_REASON, hasE2EUser } from '../auth-env';

const LOCALE = '/es';
const AXE_PATH = createRequire(__filename).resolve('axe-core/axe.min.js');

type AxeViolation = { id: string; nodes: { target: string[]; failureSummary?: string }[] };

async function axeViolations(page: Page, include: string, rules: string[]): Promise<AxeViolation[]> {
  await page.addScriptTag({ path: AXE_PATH });
  return page.evaluate(
    async ({ include, rules }) => {
      const axe = (
        window as unknown as { axe: { run: (...args: unknown[]) => Promise<{ violations: AxeViolation[] }> } }
      ).axe;
      const { violations } = await axe.run({ include: [include] }, { runOnly: { type: 'rule', values: rules } });
      return violations.map((v) => ({
        id: v.id,
        nodes: v.nodes.map((n) => ({ target: n.target, failureSummary: n.failureSummary })),
      }));
    },
    { include, rules },
  );
}

test.describe('Signed-in accessibility', () => {
  test.skip(!hasE2EUser, E2E_USER_SKIP_REASON);

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`sidebar text meets AA contrast (${colorScheme})`, async ({ page, isMobile }) => {
      test.skip(isMobile, 'The sidebar is desktop-only');
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await page.goto(`${LOCALE}/cv-roast`);
      const sidebar = page.locator('aside');
      await expect(sidebar.getByText('Prepara', { exact: true })).toBeVisible({ timeout: 15_000 });

      expect(await axeViolations(page, 'aside', ['color-contrast'])).toEqual([]);
    });
  }
});

test.describe('Signed-in layout stability', () => {
  test.skip(!hasE2EUser, E2E_USER_SKIP_REASON);

  test('Tu búsqueda settles without layout shift (CLS < 0.1)', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Measured on the mobile layout, where the cards stack');
    await page.addInitScript(() => {
      const w = window as unknown as { __cls: number };
      w.__cls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
          if (!entry.hadRecentInput) w.__cls += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto(`${LOCALE}/job-search`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
    // Every card on the home resolves its own query; give the last one time to land.
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(3_000);

    const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
    expect(cls).toBeLessThan(0.1);
  });
});
