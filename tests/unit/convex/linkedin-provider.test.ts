// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

// `convex/auth.ts` registers LinkedIn only while the server gate is on, and
// reads it when the module loads, so the gate must be on before any import.
vi.hoisted(() => {
  process.env.LINKEDIN_AUTH_ENABLED = 'true';
  process.env.AUTH_LINKEDIN_ID = 'test-client-id';
  process.env.AUTH_LINKEDIN_SECRET = 'test-client-secret';
});

import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';
import { createOrUpdateAuthUser } from '../../../convex/auth';
import { isLinkedInAuthEnabled, linkedinProfile, linkedinProvider } from '../../../convex/lib/linkedinProvider';

type T = ReturnType<typeof makeConvexTest>;

const claims = {
  sub: 'li-1',
  name: 'Ana Ruiz',
  email: 'ana@example.com',
  picture: 'https://media.licdn.com/dms/image/a.jpg?e=1',
};

function seedLegacyUser(t: T, email: string, extra: { name?: string; image?: string } = { name: 'Legacy' }) {
  return t.run((ctx) => ctx.db.insert('users', { email, normalizedEmail: email, ...extra, createdAt: Date.now() }));
}

/** The registered provider's own profile mapping, as Convex Auth applies it. */
function mapClaims(profileClaims: Record<string, unknown>) {
  const mapProfile = linkedinProvider.options?.profile;
  if (!mapProfile) throw new Error('linkedinProvider has no profile mapping');
  return mapProfile(profileClaims as never, {} as never) as ReturnType<typeof linkedinProfile>;
}

/** A LinkedIn redirect sign-in through `auth:store` (`userOAuth`), as the callback runs it. */
async function signInWithLinkedIn(t: T, profileClaims: Record<string, unknown>) {
  const signature = `sig-${String(profileClaims.sub)}-${Math.random()}`;
  await t.run((ctx) => ctx.db.insert('authVerifiers', { signature }));
  const { id, ...profile } = mapClaims(profileClaims);
  await t.mutation(internal.auth.store, {
    args: { type: 'userOAuth', provider: 'linkedin', providerAccountId: id, profile, signature },
  });
  const account = await t.run((ctx) =>
    ctx.db
      .query('authAccounts')
      .withIndex('providerAndAccountId', (q) => q.eq('provider', 'linkedin').eq('providerAccountId', id))
      .unique(),
  );
  if (!account) throw new Error('no LinkedIn account was created');
  return account;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

/**
 * OAuth hands out a session straight after `createOrUpdateUser`, with no OTP
 * step, so an address LinkedIn has not verified must never create or link a
 * TOPTECH account.
 */
describe('LinkedIn sign-in', () => {
  it('the registered provider maps the email_verified claim, which the default mapping drops', () => {
    expect(mapClaims({ ...claims, email_verified: true })).toEqual({
      id: 'li-1',
      name: 'Ana Ruiz',
      email: 'ana@example.com',
      image: claims.picture,
      emailVerified: true,
    });
    expect(mapClaims({ ...claims, email_verified: 'true' }).emailVerified).toBe(true);
    expect(mapClaims({ ...claims, email_verified: false }).emailVerified).toBe(false);
    expect(mapClaims(claims).emailVerified).toBe(false);
  });

  it('an unverified address cannot claim a legacy row or pre-create one', async () => {
    const t = makeConvexTest();
    await seedLegacyUser(t, 'ana@example.com');
    await expect(signInWithLinkedIn(t, { ...claims, email_verified: false })).rejects.toThrow(
      /OAUTH_EMAIL_NOT_VERIFIED/,
    );
    await expect(signInWithLinkedIn(t, { ...claims, sub: 'li-2', email: 'new@example.com' })).rejects.toThrow(
      /OAUTH_EMAIL_NOT_VERIFIED/,
    );
    const state = await t.run(async (ctx) => ({
      users: await ctx.db.query('users').collect(),
      accounts: await ctx.db.query('authAccounts').collect(),
    }));
    expect(state.users).toHaveLength(1);
    expect(state.accounts).toEqual([]);
  });

  it('a verified address links to the existing row or creates one, and stamps the account verified', async () => {
    const t = makeConvexTest();
    const legacyId = await seedLegacyUser(t, 'ana@example.com');
    const linked = await signInWithLinkedIn(t, { ...claims, email_verified: true });
    expect(linked).toMatchObject({ userId: legacyId, emailVerified: 'ana@example.com' });

    const fresh = await signInWithLinkedIn(t, {
      ...claims,
      sub: 'li-2',
      email: 'new@example.com',
      email_verified: 'true',
    });
    expect(await t.run((ctx) => ctx.db.get(fresh.userId))).toMatchObject({
      email: 'new@example.com',
      name: 'Ana Ruiz',
    });
  });

  it('a verified address does not link to an account through a +tag alias', async () => {
    const t = makeConvexTest();
    const ownerId = await seedLegacyUser(t, 'ana@example.com');
    await expect(
      signInWithLinkedIn(t, { ...claims, email: 'ana+li@example.com', email_verified: true }),
    ).rejects.toThrow(/EMAIL_ALREADY_IN_USE/);
    expect(await t.run((ctx) => ctx.db.get(ownerId))).toMatchObject({ email: 'ana@example.com' });
  });

  it('the newsletter opt-in activates for a LinkedIn-only account', async () => {
    const t = makeConvexTest();
    const account = await signInWithLinkedIn(t, { ...claims, email_verified: true });
    await t.withIdentity({ subject: account.userId }).mutation(api.newsletter.subscribeSelf, {});
    const row = await t.run((ctx) =>
      ctx.db
        .query('newsletterSubscribers')
        .withIndex('by_email', (q) => q.eq('email', 'ana@example.com'))
        .first(),
    );
    expect(row).toMatchObject({ status: 'active', source: 'signup' });
  });

  it('is refused on the server while the launch gate is off', async () => {
    const t = makeConvexTest();
    vi.stubEnv('LINKEDIN_AUTH_ENABLED', 'false');
    expect(isLinkedInAuthEnabled()).toBe(false);
    await expect(signInWithLinkedIn(t, { ...claims, email_verified: true })).rejects.toThrow(/LINKEDIN_AUTH_DISABLED/);
    expect(await t.run((ctx) => ctx.db.query('users').collect())).toEqual([]);

    vi.stubEnv('LINKEDIN_AUTH_ENABLED', 'true');
    vi.stubEnv('AUTH_LINKEDIN_SECRET', '');
    expect(isLinkedInAuthEnabled()).toBe(false);
  });
});

describe('profile refresh on a linked sign-in', () => {
  async function seedLinked(t: T, provider: string, user: { name?: string; image?: string }) {
    return t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', {
        email: 'linked@example.com',
        normalizedEmail: 'linked@example.com',
        ...user,
        createdAt: 1,
      });
      await ctx.db.insert('authAccounts', { userId, provider, providerAccountId: `${provider}-1` });
      return userId;
    });
  }

  function refresh(t: T, userId: Id<'users'>, provider: string, profile: Record<string, unknown>) {
    return t.run((ctx) =>
      createOrUpdateAuthUser(ctx, {
        existingUserId: userId,
        type: 'oauth',
        provider: { id: provider } as never,
        profile: { email: 'linked@example.com', emailVerified: true, ...profile },
      }),
    );
  }

  it('never reverts a name the user edited, for any provider', async () => {
    const t = makeConvexTest();
    for (const provider of ['google', 'linkedin']) {
      const userId = await seedLinked(t, provider, { name: 'Ana R.' });
      await refresh(t, userId, provider, { name: 'Ana Ruiz' });
      expect((await t.run((ctx) => ctx.db.get(userId)))?.name).toBe('Ana R.');
    }
  });

  it('fills a missing name or photo', async () => {
    const t = makeConvexTest();
    const userId = await seedLinked(t, 'linkedin', {});
    await refresh(t, userId, 'linkedin', { name: 'Ana Ruiz', image: claims.picture });
    expect(await t.run((ctx) => ctx.db.get(userId))).toMatchObject({ name: 'Ana Ruiz', image: claims.picture });
  });

  it("replaces the provider's own expiring photo but keeps another provider's", async () => {
    const t = makeConvexTest();
    const fresh = 'https://media.licdn.com/dms/image/a.jpg?e=2';

    const linkedinOnly = await seedLinked(t, 'linkedin', { image: claims.picture });
    await refresh(t, linkedinOnly, 'linkedin', { image: fresh });
    expect((await t.run((ctx) => ctx.db.get(linkedinOnly)))?.image).toBe(fresh);

    const googlePhoto = 'https://lh3.googleusercontent.com/a/photo';
    const dualLinked = await seedLinked(t, 'linkedin', { image: googlePhoto });
    await refresh(t, dualLinked, 'linkedin', { image: fresh });
    expect((await t.run((ctx) => ctx.db.get(dualLinked)))?.image).toBe(googlePhoto);
  });
});

describe('first sign-in guard', () => {
  it('lets only a Password sign-up go on unverified, not another credentials provider', async () => {
    const t = makeConvexTest();
    const signUp = (provider: string) =>
      t.run((ctx) =>
        createOrUpdateAuthUser(ctx, {
          existingUserId: null,
          type: 'credentials',
          provider: { id: provider } as never,
          profile: { email: `${provider}@example.com` },
        }),
      );
    await expect(signUp('future-token-provider')).rejects.toThrow(/OAUTH_EMAIL_NOT_VERIFIED/);
    await expect(signUp('password')).resolves.toBeDefined();
  });
});
