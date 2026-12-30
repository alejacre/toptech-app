// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

async function setup() {
  const t = makeConvexTest();
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert('users', { email: 'profile@test.com' });
    await ctx.db.insert('userProfiles', {
      userId: id,
      summary: 'old',
      structuredProfile: { sector: 'Tech', aspirations: { trackPreference: 'ic' } },
      rawResponses: [],
      createdAt: 1,
      updatedAt: 1,
    });
    return id;
  });
  const asUser = t.withIdentity({ subject: userId as string });
  const profile = () => t.run((ctx) => ctx.db.query('userProfiles').first());
  return { t, asUser, profile };
}

describe('onboarding.updateProfileField', () => {
  it('patches top-level, nested and aspiration fields and keeps the rest', async () => {
    const { asUser, profile } = await setup();
    await asUser.mutation(api.onboarding.updateProfileField, { field: 'summary', value: 'new' });
    await asUser.mutation(api.onboarding.updateProfileField, { field: 'structuredProfile.keySkills', value: ['TS'] });
    await asUser.mutation(api.onboarding.updateProfileField, {
      field: 'structuredProfile.aspirations.targetRole',
      value: 'PM',
    });
    expect(await profile()).toMatchObject({
      summary: 'new',
      structuredProfile: {
        sector: 'Tech',
        keySkills: ['TS'],
        aspirations: { trackPreference: 'ic', targetRole: 'PM' },
      },
    });
  });

  it('rejects unknown fields, wrong value types and guests', async () => {
    const { t, asUser } = await setup();
    await expect(
      asUser.mutation(api.onboarding.updateProfileField, { field: 'structuredProfile.onboardingMode', value: 'x' }),
    ).rejects.toThrow(/Field not allowed/);
    await expect(
      asUser.mutation(api.onboarding.updateProfileField, { field: 'structuredProfile.yearsOfExperience', value: '5' }),
    ).rejects.toThrow(/Invalid value/);
    await expect(
      asUser.mutation(api.onboarding.updateProfileField, { field: 'structuredProfile.keySkills', value: [1] }),
    ).rejects.toThrow(/Invalid value/);
    await expect(t.mutation(api.onboarding.updateProfileField, { field: 'summary', value: 'x' })).rejects.toThrow(
      /Not authenticated/,
    );
  });
});
