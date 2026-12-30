// @vitest-environment node
import { afterEach, describe, it, expect, vi } from 'vitest';
import { ConvexError } from 'convex/values';
import { makeConvexTest } from '../_convex-test-setup';
import { linkOrCreateUserForNewAccount } from '../../../convex/lib/authUserLink';
import { createOrUpdateAuthUser } from '../../../convex/auth';
import type { MutationCtx } from '../../../convex/_generated/server';

async function usersCount(ctx: MutationCtx) {
  const row = await ctx.db
    .query('tableCounts')
    .withIndex('by_tableName', (q) => q.eq('tableName', 'users'))
    .first();
  return row?.count;
}

/**
 * Account linking at sign-up. Password sign-ups reach the auth callback BEFORE
 * the OTP is verified, so an unverified email claim must never take over a
 * live account (one that already owns an auth account) — that would let a
 * stranger attach their own password credential to it and rewrite its profile.
 */
describe('linkOrCreateUserForNewAccount', () => {
  it('creates a fresh verified user and bumps the users count', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) =>
      linkOrCreateUserForNewAccount(ctx, { email: 'New.Person@example.com', emailVerified: true }),
    );
    const { user, count } = await t.run(async (ctx) => ({
      user: await ctx.db.get(userId),
      count: await usersCount(ctx),
    }));
    expect(user).toMatchObject({
      email: 'new.person@example.com',
      normalizedEmail: 'new.person@example.com',
      canonicalEmailKey: 'new.person@example.com',
    });
    expect(user?.signupPendingVerification).toBeUndefined();
    expect(user?.signupCompletedAt).toBe(user?.createdAt);
    expect(count).toBe(1);
  });

  it('counts an unverified password sign-up only once its OTP is verified', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) =>
      linkOrCreateUserForNewAccount(ctx, { email: 'pending@example.com', emailVerified: false }),
    );
    const before = await t.run(async (ctx) => ({ user: await ctx.db.get(userId), count: await usersCount(ctx) }));
    expect(before.user?.signupPendingVerification).toBe(true);
    expect(before.user?.signupCompletedAt).toBeUndefined();
    expect(before.count).toBeUndefined();

    // The OTP: Convex Auth calls the callback for the existing account with type 'verification'.
    const verify = () =>
      t.run((ctx) =>
        createOrUpdateAuthUser(ctx, {
          existingUserId: userId,
          type: 'verification',
          provider: {} as never,
          profile: { email: 'pending@example.com', emailVerified: true },
        }),
      );
    await verify();
    const completedAt = (await t.run((ctx) => ctx.db.get(userId)))?.signupCompletedAt;
    await verify(); // a later reset or sign-in OTP does not count again

    const after = await t.run(async (ctx) => ({ user: await ctx.db.get(userId), count: await usersCount(ctx) }));
    expect(after.user?.signupPendingVerification).toBeUndefined();
    expect(completedAt).toEqual(expect.any(Number));
    expect(after.user?.signupCompletedAt).toBe(completedAt);
    expect(after.count).toBe(1);
  });

  it('completes a pending sign-up when a verified provider links to it', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) =>
      linkOrCreateUserForNewAccount(ctx, { email: 'later.google@example.com', emailVerified: false }),
    );
    const linked = await t.run((ctx) =>
      linkOrCreateUserForNewAccount(ctx, { email: 'later.google@example.com', emailVerified: true }),
    );
    expect(linked).toBe(userId);
    const after = await t.run(async (ctx) => ({ user: await ctx.db.get(userId), count: await usersCount(ctx) }));
    expect(after.user?.signupPendingVerification).toBeUndefined();
    expect(after.user?.signupCompletedAt).toEqual(expect.any(Number));
    expect(after.count).toBe(1);
  });

  it('unverified sign-up cannot link to a user who already owns an auth account', async () => {
    const t = makeConvexTest();
    const victimId = await t.run(async (ctx) => {
      const id = await ctx.db.insert('users', {
        email: 'victim@example.com',
        normalizedEmail: 'victim@example.com',
        name: 'Victim',
        createdAt: Date.now(),
      });
      await ctx.db.insert('authAccounts', { userId: id, provider: 'google', providerAccountId: 'g-1' });
      return id;
    });

    for (const email of ['victim@example.com', 'victim+attacker@example.com']) {
      await expect(
        t.run((ctx) =>
          linkOrCreateUserForNewAccount(ctx, {
            email,
            name: 'Attacker',
            image: 'https://x/evil.png',
            emailVerified: false,
          }),
        ),
      ).rejects.toThrow(ConvexError);
    }
    const victim = await t.run((ctx) => ctx.db.get(victimId));
    expect(victim).toMatchObject({ email: 'victim@example.com', name: 'Victim' });
    expect(victim?.image).toBeUndefined();
  });

  it('unverified sign-up claims a legacy row without writing profile data to it', async () => {
    const t = makeConvexTest();
    const legacyId = await t.run((ctx) =>
      ctx.db.insert('users', { email: 'legacy@example.com', normalizedEmail: 'legacy@example.com', createdAt: 1 }),
    );
    const linked = await t.run((ctx) =>
      linkOrCreateUserForNewAccount(ctx, {
        email: 'legacy+tag@example.com',
        name: 'Claimer',
        image: 'https://x/pic.png',
        emailVerified: false,
      }),
    );
    expect(linked).toBe(legacyId);
    const row = await t.run((ctx) => ctx.db.get(legacyId));
    expect(row).toMatchObject({ email: 'legacy@example.com', normalizedEmail: 'legacy@example.com' });
    expect(row?.name).toBeUndefined();
    expect(row?.image).toBeUndefined();
  });

  it('verified (OAuth) sign-up links to the existing account and fills empty profile fields', async () => {
    const t = makeConvexTest();
    const existingId = await t.run(async (ctx) => {
      const id = await ctx.db.insert('users', {
        email: 'Owner@Example.com',
        normalizedEmail: 'owner@example.com',
        createdAt: 1,
      });
      await ctx.db.insert('authAccounts', { userId: id, provider: 'password', providerAccountId: 'owner@example.com' });
      return id;
    });
    const linked = await t.run((ctx) =>
      linkOrCreateUserForNewAccount(ctx, {
        email: 'owner@example.com',
        name: 'Owner',
        image: 'https://x/owner.png',
        emailVerified: true,
      }),
    );
    expect(linked).toBe(existingId);
    const row = await t.run((ctx) => ctx.db.get(existingId));
    expect(row).toMatchObject({ email: 'owner@example.com', name: 'Owner', image: 'https://x/owner.png' });
  });

  it('rejects a different sub-address of an inbox that already has several rows', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      await ctx.db.insert('users', { email: 'dup+a@example.com', normalizedEmail: 'dup@example.com', createdAt: 1 });
      await ctx.db.insert('users', { email: 'dup+b@example.com', normalizedEmail: 'dup@example.com', createdAt: 1 });
    });
    await expect(
      t.run((ctx) => linkOrCreateUserForNewAccount(ctx, { email: 'dup+c@example.com', emailVerified: true })),
    ).rejects.toThrow(ConvexError);
  });
});

describe('createOrUpdateAuthUser while the tools are closed', () => {
  afterEach(() => vi.unstubAllEnvs());
  const profile = { email: 'late@example.com', emailVerified: true };

  it('refuses a new account and still signs an existing one in', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_CLOSED', 'true');
    const t = makeConvexTest();
    await expect(
      t.run((ctx) =>
        createOrUpdateAuthUser(ctx, {
          existingUserId: null,
          type: 'oauth',
          provider: { id: 'google' } as never,
          profile,
        }),
      ),
    ).rejects.toThrow('SIGNUPS_CLOSED');
    expect(await t.run((ctx) => ctx.db.query('users').collect())).toEqual([]);

    // Someone who registered another way, or a row seeded before its first sign-in, still links.
    const existingUserId = await t.run((ctx) =>
      ctx.db.insert('users', { email: profile.email, normalizedEmail: profile.email, createdAt: 1 }),
    );
    const signedIn = await t.run((ctx) =>
      createOrUpdateAuthUser(ctx, {
        existingUserId: null,
        type: 'oauth',
        provider: { id: 'google' } as never,
        profile,
      }),
    );
    expect(signedIn).toBe(existingUserId);
  });

  it('gives a taken address the same error as a new one', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_CLOSED', 'true');
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', {
        email: 'has@example.com',
        normalizedEmail: 'has@example.com',
        createdAt: 1,
      });
      await ctx.db.insert('authAccounts', { userId, provider: 'password', providerAccountId: 'has@example.com' });
    });
    for (const email of ['has@example.com', 'new@example.com']) {
      await expect(t.run((ctx) => linkOrCreateUserForNewAccount(ctx, { email, emailVerified: false }))).rejects.toThrow(
        'SIGNUPS_CLOSED',
      );
    }
  });
});
