// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { ACCOUNT_LIMITS } from '../../../convex/lib/accountLimits';
import { makeConvexTest, seedSignedInUser } from '../_convex-test-setup';

describe('users.updateProfile', () => {
  it('saves name, phone and salary within their bounds', async () => {
    const t = makeConvexTest();
    const { asUser, userId } = await seedSignedInUser(t);

    await asUser.mutation(api.users.updateProfile, {
      name: 'N'.repeat(ACCOUNT_LIMITS.name),
      phone: '6'.repeat(ACCOUNT_LIMITS.phone),
      currentSalary: ACCOUNT_LIMITS.currentSalary,
    });

    const user = await t.run((ctx) => ctx.db.get(userId));
    expect(user).toMatchObject({
      name: 'N'.repeat(ACCOUNT_LIMITS.name),
      phone: '6'.repeat(ACCOUNT_LIMITS.phone),
      currentSalary: ACCOUNT_LIMITS.currentSalary,
    });
    await asUser.mutation(api.users.updateProfile, { currentSalary: 0 });
    expect((await t.run((ctx) => ctx.db.get(userId)))?.currentSalary).toBe(0);
  });

  it.each([
    ['a name over the limit', { name: 'N'.repeat(ACCOUNT_LIMITS.name + 1) }, /name takes up to/],
    ['a phone over the limit', { phone: '6'.repeat(ACCOUNT_LIMITS.phone + 1) }, /phone takes up to/],
    ['a NaN salary', { currentSalary: Number.NaN }, /current salary is a number/],
    ['an infinite salary', { currentSalary: Number.POSITIVE_INFINITY }, /current salary is a number/],
    ['a negative salary', { currentSalary: -1 }, /current salary is a number/],
    ['a salary over the limit', { currentSalary: ACCOUNT_LIMITS.currentSalary + 1 }, /current salary is a number/],
  ])('refuses %s and keeps the stored profile', async (_case, args, message) => {
    const t = makeConvexTest();
    const { asUser, userId } = await seedSignedInUser(t);
    await asUser.mutation(api.users.updateProfile, {
      name: 'Synthetic Name',
      phone: '600000000',
      currentSalary: 30_000,
    });

    await expect(asUser.mutation(api.users.updateProfile, args)).rejects.toThrow(message);

    const user = await t.run((ctx) => ctx.db.get(userId));
    expect(user).toMatchObject({ name: 'Synthetic Name', phone: '600000000', currentSalary: 30_000 });
  });

  it('saves other fields when a value stored before the bounds is sent back unchanged', async () => {
    const t = makeConvexTest();
    const { asUser, userId } = await seedSignedInUser(t);
    const legacyName = 'N'.repeat(ACCOUNT_LIMITS.name + 30);
    await t.run((ctx) => ctx.db.patch(userId, { name: legacyName }));

    // The profile form sends every field, the stored name included.
    await asUser.mutation(api.users.updateProfile, { name: legacyName, phone: '611111111' });

    const user = await t.run((ctx) => ctx.db.get(userId));
    expect(user).toMatchObject({ name: legacyName, phone: '611111111' });
  });

  it('accepts salaries in currencies that run to hundreds of millions', async () => {
    const t = makeConvexTest();
    const { asUser, userId } = await seedSignedInUser(t);
    await asUser.mutation(api.users.updateProfile, { currentSalary: 180_000_000 });
    expect(await t.run((ctx) => ctx.db.get(userId))).toMatchObject({ currentSalary: 180_000_000 });
  });
});
