// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import { googleProfile } from '../../../convex/auth';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * Google redirect sign-in goes through `auth:store` (`userOAuth`) with the
 * profile our Google provider maps. Only an address Google reports as
 * verified (`email_verified: true`) may link to an existing account; an
 * unverified one is handled like an unverified password sign-up.
 */

async function seedLiveAccount(t: ReturnType<typeof makeConvexTest>) {
  return t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {
      email: 'owner@example.com',
      normalizedEmail: 'owner@example.com',
      name: 'Owner',
      createdAt: 1,
    });
    await ctx.db.insert('authAccounts', { userId, provider: 'password', providerAccountId: 'owner@example.com' });
    return userId;
  });
}

async function googleRedirectSignIn(t: ReturnType<typeof makeConvexTest>, claims: Record<string, unknown>) {
  const signature = `sig-${String(claims.sub)}`;
  await t.run((ctx) => ctx.db.insert('authVerifiers', { signature }));
  const { id, ...profile } = googleProfile(claims as Parameters<typeof googleProfile>[0]);
  return t.mutation(internal.auth.store, {
    args: { type: 'userOAuth', provider: 'google', providerAccountId: id, profile, signature },
  });
}

describe('googleProfile', () => {
  it('maps emailVerified only from email_verified === true', () => {
    const base = { sub: 'g-1', email: 'a@example.com', name: 'A', picture: 'https://x/a.png' };
    expect(googleProfile({ ...base, email_verified: true } as never)).toEqual({
      id: 'g-1',
      email: 'a@example.com',
      name: 'A',
      image: 'https://x/a.png',
      emailVerified: true,
    });
    expect(googleProfile({ ...base, email_verified: false } as never).emailVerified).toBe(false);
    expect(googleProfile({ ...base, email_verified: 'true' } as never).emailVerified).toBe(false);
    expect(googleProfile(base as never).emailVerified).toBe(false);
  });
});

describe('Google redirect sign-in', () => {
  it('links a verified Google address to the existing account', async () => {
    const t = makeConvexTest();
    const ownerId = await seedLiveAccount(t);

    await googleRedirectSignIn(t, { sub: 'g-verified', email: 'owner@example.com', email_verified: true });

    const account = await t.run((ctx) =>
      ctx.db
        .query('authAccounts')
        .withIndex('providerAndAccountId', (q) => q.eq('provider', 'google').eq('providerAccountId', 'g-verified'))
        .unique(),
    );
    expect(account?.userId).toBe(ownerId);
  });

  it('refuses a first sign-in with an unverified Google address', async () => {
    const t = makeConvexTest();
    const ownerId = await seedLiveAccount(t);
    const adminId = await t.run((ctx) =>
      // An admin-seeded placeholder (users.setAdmin): no auth account yet.
      ctx.db.insert('users', {
        email: 'seeded.admin@example.com',
        normalizedEmail: 'seeded.admin@example.com',
        canonicalEmailKey: 'seeded.admin@example.com',
        isAdmin: true,
        createdAt: 1,
      }),
    );
    const before = await t.run((ctx) => ctx.db.query('users').collect());

    for (const [sub, email] of [
      ['g-live', 'owner@example.com'],
      ['g-admin', 'seeded.admin@example.com'],
      ['g-fresh', 'fresh.person@example.com'],
    ]) {
      await expect(googleRedirectSignIn(t, { sub, email, email_verified: false })).rejects.toThrow(
        'OAUTH_EMAIL_NOT_VERIFIED',
      );
    }

    const state = await t.run(async (ctx) => ({
      users: await ctx.db.query('users').collect(),
      googleAccounts: (await ctx.db.query('authAccounts').collect()).filter((row) => row.provider === 'google'),
      owner: await ctx.db.get(ownerId),
      admin: await ctx.db.get(adminId),
    }));
    expect(state.users).toHaveLength(before.length);
    expect(state.googleAccounts).toEqual([]);
    expect(state.owner).toMatchObject({ email: 'owner@example.com', name: 'Owner' });
    expect(state.admin?.name).toBeUndefined();
  });
});
