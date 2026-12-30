// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

const draft = {
  mode: 'quick',
  step: 'aspirations',
  quickModeAnswers: { sector: 'Tech', experience: '2-5 años', level: 'Mid', role: 'Backend' },
  aspirationAnswers: { trackPreference: 'ic' },
  currentQuickIndex: 3,
  currentAspirationIndex: 1,
};

async function seedUser(t: ReturnType<typeof makeConvexTest>, email: string) {
  return t.run((ctx) => ctx.db.insert('users', { email }));
}

describe('onboarding drafts', () => {
  it('round-trips a draft for its owner and upserts on repeat saves', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t, 'draft@test.com');
    const asUser = t.withIdentity({ subject: userId as string });

    expect(await asUser.query(api.onboarding.getDraft, {})).toBeNull();

    await asUser.mutation(api.onboarding.saveDraft, draft);
    await asUser.mutation(api.onboarding.saveDraft, { ...draft, currentAspirationIndex: 2 });

    const stored = await asUser.query(api.onboarding.getDraft, {});
    expect(stored).toMatchObject({ ...draft, currentAspirationIndex: 2 });

    const rows = await t.run((ctx) => ctx.db.query('onboardingDrafts').collect());
    expect(rows).toHaveLength(1);
  });

  it('never leaks a draft to another user or to guests', async () => {
    const t = makeConvexTest();
    const owner = await seedUser(t, 'owner@test.com');
    const other = await seedUser(t, 'other@test.com');
    await t.withIdentity({ subject: owner as string }).mutation(api.onboarding.saveDraft, draft);

    expect(await t.withIdentity({ subject: other as string }).query(api.onboarding.getDraft, {})).toBeNull();
    expect(await t.query(api.onboarding.getDraft, {})).toBeNull();
    await expect(t.mutation(api.onboarding.saveDraft, draft)).rejects.toThrow('Not authenticated');
  });

  it('rejects payloads that could carry free text', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t, 'strict@test.com');
    const asUser = t.withIdentity({ subject: userId as string });

    await expect(
      asUser.mutation(api.onboarding.saveDraft, {
        ...draft,
        quickModeAnswers: { ...draft.quickModeAnswers, notes: 'I worked at ACME for 6 years' },
      }),
    ).rejects.toThrow('Invalid onboarding draft');
    await expect(asUser.mutation(api.onboarding.saveDraft, { ...draft, step: 'opening' })).rejects.toThrow(
      'Invalid onboarding draft',
    );
    expect(await asUser.query(api.onboarding.getDraft, {})).toBeNull();
  });

  it('clears the draft explicitly and when onboarding is skipped', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t, 'skip@test.com');
    const asUser = t.withIdentity({ subject: userId as string });

    await asUser.mutation(api.onboarding.saveDraft, draft);
    await asUser.mutation(api.onboarding.clearDraft, {});
    expect(await asUser.query(api.onboarding.getDraft, {})).toBeNull();

    await asUser.mutation(api.onboarding.saveDraft, draft);
    await asUser.mutation(api.onboarding.skipOnboarding, {});
    expect(await asUser.query(api.onboarding.getDraft, {})).toBeNull();
    const status = await asUser.query(api.onboarding.getOnboardingStatus, {});
    expect(status?.skippedOnboarding).toBe(true);
  });
});

const storedProfile = {
  summary: 'Placeholder summary',
  structuredProfile: {
    sector: 'Tech',
    targetRole: 'Backend',
    onboardingMode: 'quick',
    aspirations: { trackPreference: 'ic', targetRole: 'Staff Engineer', targetSeniority: 'staff' },
  },
  rawResponses: [{ question: 'Placeholder question', response: 'Placeholder answer', responseMethod: 'text' }],
  createdAt: 1,
  updatedAt: 1,
};

async function seedProfile(t: ReturnType<typeof makeConvexTest>, email: string) {
  const userId = await seedUser(t, email);
  await t.run((ctx) => ctx.db.insert('userProfiles', { userId, ...storedProfile }));
  return t.withIdentity({ subject: userId as string });
}

describe('onboarding.updateProfileField', () => {
  it.each(['structuredProfile.onboardingMode', 'rawResponses', 'userId'])(
    'refuses %s, which is not an editable field',
    async (field) => {
      const t = makeConvexTest();
      const asUser = await seedProfile(t, 'allowlist@test.com');

      await expect(asUser.mutation(api.onboarding.updateProfileField, { field, value: 'tampered' })).rejects.toThrow(
        /Field not allowed/,
      );
      expect(await asUser.query(api.onboarding.getMyProfile, {})).toMatchObject(storedProfile);
    },
  );

  it('patches one aspiration and keeps the rest of the profile', async () => {
    const t = makeConvexTest();
    const asUser = await seedProfile(t, 'aspiration@test.com');

    await asUser.mutation(api.onboarding.updateProfileField, {
      field: 'structuredProfile.aspirations.targetRole',
      value: 'Principal Engineer',
    });

    expect(await asUser.query(api.onboarding.getMyProfile, {})).toMatchObject({
      summary: storedProfile.summary,
      rawResponses: storedProfile.rawResponses,
      structuredProfile: {
        sector: 'Tech',
        targetRole: 'Backend',
        onboardingMode: 'quick',
        aspirations: { trackPreference: 'ic', targetRole: 'Principal Engineer', targetSeniority: 'staff' },
      },
    });
  });

  it('rejects an edit when the caller has no profile', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t, 'noprofile@test.com');
    const asUser = t.withIdentity({ subject: userId as string });

    await expect(
      asUser.mutation(api.onboarding.updateProfileField, { field: 'structuredProfile.sector', value: 'Finance' }),
    ).rejects.toThrow('Profile not found');
  });

  it("patches only the caller's own profile", async () => {
    const t = makeConvexTest();
    // The other user's row goes in first, so a lookup without the userId filter would land on it.
    const other = await seedProfile(t, 'other-profile@test.com');
    const owner = await seedProfile(t, 'owner-profile@test.com');

    await owner.mutation(api.onboarding.updateProfileField, { field: 'structuredProfile.sector', value: 'Finance' });

    expect(await owner.query(api.onboarding.getMyProfile, {})).toMatchObject({
      structuredProfile: { sector: 'Finance' },
    });
    expect(await other.query(api.onboarding.getMyProfile, {})).toMatchObject(storedProfile);
  });

  it('stamps onboardedAt on the first profile and keeps it on later saves', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t, 'stamp@test.com');
    const asUser = t.withIdentity({ subject: userId as string });
    const { createdAt: _c, updatedAt: _u, ...profile } = storedProfile;

    await asUser.mutation(api.onboarding.upsertProfile, profile);
    const first = (await t.run((ctx) => ctx.db.get(userId)))?.onboardedAt;
    await asUser.mutation(api.onboarding.upsertProfile, { ...profile, summary: 'Updated summary' });
    const second = (await t.run((ctx) => ctx.db.get(userId)))?.onboardedAt;

    expect(first).toEqual(expect.any(Number));
    expect(second).toBe(first);
  });
});
