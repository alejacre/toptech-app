// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

const analysis = {
  baseRange: { low: 50_000, median: 60_000, high: 70_000 },
  totalCompRange: { low: 55_000, high: 80_000 },
  byCompanyType: [
    {
      type: 'Product',
      baseRange: { low: 50_000, high: 70_000 },
      notes: 'Representative range',
    },
  ],
  negotiationTips: ['Use the market median'],
  marketContext: 'Stable market',
  narrative: 'I can anchor the conversation in market data.',
  disclaimer: 'Estimate only.',
};

const formData = {
  role: 'Software Engineer',
  companyOrSector: 'Technology',
  location: 'Madrid',
  yearsExperience: '4',
  level: 'senior',
  workMode: 'hybrid',
};

async function seedUser() {
  const t = makeConvexTest();
  const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'user@test.com', currentSalary: 45_000 }));
  return { t, userId, asUser: t.withIdentity({ subject: userId as string }) };
}

describe('salary analysis currencies', () => {
  it('applies explicit legacy defaults when older clients omit structured salary fields', async () => {
    const { t, asUser } = await seedUser();
    const id = await asUser.mutation(internal.salaryAnalyses.saveForUser, { formData, analysis });

    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.formData).toMatchObject({
      countryCode: 'ES',
      currencyCode: 'EUR',
      payPeriod: 'annual',
      locale: 'es',
    });
  });

  it('persists market, local currency, pay period, and locale in recent sessions', async () => {
    const { asUser } = await seedUser();
    await asUser.mutation(internal.salaryAnalyses.saveForUser, {
      formData: {
        ...formData,
        countryCode: 'CH',
        currencyCode: 'CHF',
        payPeriod: 'hourly',
        locale: 'fr',
      },
      analysis,
    });

    const recent = await asUser.query(api.salaryAnalyses.getMyRecent, {});
    expect(recent[0]).toMatchObject({
      countryCode: 'CH',
      currencyCode: 'CHF',
      payPeriod: 'hourly',
      locale: 'fr',
    });
  });

  it('reads historical rows without new fields as ES/EUR/annual/es', async () => {
    const { t, userId, asUser } = await seedUser();
    const id = await t.run((ctx) =>
      ctx.db.insert('salaryAnalyses', {
        userId,
        formData,
        analysis,
        createdAt: Date.now(),
      }),
    );

    const row = await asUser.query(api.salaryAnalyses.getById, { id });
    expect(row?.formData).toMatchObject({
      countryCode: 'ES',
      currencyCode: 'EUR',
      payPeriod: 'annual',
      locale: 'es',
    });
  });

  it('backfills historical rows with the same explicit defaults', async () => {
    const { t, userId } = await seedUser();
    const id = await t.run((ctx) =>
      ctx.db.insert('salaryAnalyses', {
        userId,
        formData,
        analysis,
        createdAt: Date.now(),
      }),
    );

    const dryRun = await t.mutation(internal.salaryAnalyses.backfillSalaryContexts, {});
    expect(dryRun).toMatchObject({ dryRun: true, eligible: 1, updated: 0 });
    expect((await t.run((ctx) => ctx.db.get(id)))?.formData.countryCode).toBeUndefined();

    const result = await t.mutation(internal.salaryAnalyses.backfillSalaryContexts, {
      dryRun: false,
    });
    const row = await t.run((ctx) => ctx.db.get(id));

    expect(result).toMatchObject({ dryRun: false, eligible: 1, updated: 1 });
    expect(row?.formData).toMatchObject({
      countryCode: 'ES',
      currencyCode: 'EUR',
      payPeriod: 'annual',
      locale: 'es',
    });

    const retry = await t.mutation(internal.salaryAnalyses.backfillSalaryContexts, {});
    expect(retry).toMatchObject({ eligible: 0, updated: 0 });
  });

  it('preserves legacy USD requests without inventing a US market', async () => {
    const { t, asUser } = await seedUser();
    const id = await asUser.mutation(internal.salaryAnalyses.saveForUser, {
      formData: { ...formData, currencyCode: 'USD' },
      analysis,
    });

    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.formData).toMatchObject({ countryCode: 'ES', currencyCode: 'USD' });
  });

  it('rejects a currency that is invalid for the selected market', async () => {
    const { asUser } = await seedUser();

    await expect(
      asUser.mutation(internal.salaryAnalyses.saveForUser, {
        formData: { ...formData, countryCode: 'US', currencyCode: 'EUR' },
        analysis,
      }),
    ).rejects.toThrow('not supported');
  });

  it('keeps base salary and total compensation as separate persisted ranges', async () => {
    const { t, asUser } = await seedUser();
    const id = await asUser.mutation(internal.salaryAnalyses.saveForUser, {
      formData: {
        ...formData,
        countryCode: 'MX',
        currencyCode: 'MXN',
        payPeriod: 'monthly',
        currentSalary: 0,
      },
      analysis,
    });

    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.formData.currentSalary).toBe(0);
    expect(row?.analysis.baseRange).toEqual(analysis.baseRange);
    expect(row?.analysis.totalCompRange).toEqual(analysis.totalCompRange);
    expect(row?.analysis.totalCompRange).not.toEqual(row?.analysis.baseRange);
  });

  it('does not mix an analysis currency into the legacy profile salary field', async () => {
    const { t, userId, asUser } = await seedUser();
    await asUser.mutation(internal.salaryAnalyses.saveForUser, {
      formData: {
        ...formData,
        currentSalary: 100_000,
        countryCode: 'US',
        currencyCode: 'USD',
        payPeriod: 'annual',
      },
      analysis,
    });

    const user = await t.run((ctx) => ctx.db.get(userId));
    expect(user?.currentSalary).toBe(45_000);
  });
});
