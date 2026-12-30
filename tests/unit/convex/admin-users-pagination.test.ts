/**
 * admin.getUsersWithCredits pages through users and resolves each row by that
 * user's own indexes. The old query joined global windows (the newest 2000
 * subscriptions, the first 2000 limit rows, the first 500 newsletter rows), so
 * a user outside a window got the wrong plan, limits or newsletter status.
 */
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { ADMIN_USER_SEARCH_MAX, ADMIN_USERS_PAGE_MAX } from '../../../convex/admin';
import { VOICE_CHARGED_SECONDS_SEEDED } from '../../../convex/lib/tables';
import { voiceChargedSecondsKey } from '../../../convex/lib/voiceChargedSeconds';
import { asUser, makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';

const DAY_MS = 24 * 60 * 60 * 1000;
// One past each window the old query read.
const OLD_SUBSCRIPTION_WINDOW = 2000;
const OLD_LIMITS_WINDOW = 2000;
const OLD_NEWSLETTER_WINDOW = 500;

function listPage(t: ConvexTestHarness, adminId: Id<'users'>, cursor: string | null, numItems = ADMIN_USERS_PAGE_MAX) {
  return asUser(t, adminId).query(api.admin.getUsersWithCredits, { paginationOpts: { numItems, cursor } });
}

describe('admin.getUsersWithCredits beyond the old global windows', () => {
  it('shows the plan, limits and newsletter status of a user whose rows sit outside every old window', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    const { adminId, userId } = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin-windows@example.com', isAdmin: true });
      const fillerId = await ctx.db.insert('users', { email: 'filler@example.com' });
      // Older limit and newsletter rows fill the old ascending windows first.
      for (let i = 0; i < OLD_LIMITS_WINDOW; i++) {
        await ctx.db.insert('userLimits', { userId: fillerId, isBlocked: false, updatedAt: now });
      }
      for (let i = 0; i < OLD_NEWSLETTER_WINDOW; i++) {
        await ctx.db.insert('newsletterSubscribers', {
          email: `filler-${i}@example.com`,
          subscribedAt: now,
          status: 'unsubscribed',
        });
      }

      const userId = await ctx.db.insert('users', { email: 'Target@Example.com' });
      await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_monthly_4900',
        status: 'active',
        expiresAt: now + 30 * DAY_MS,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert('userLimits', { userId, salaryLimit: 7, isBlocked: true, updatedAt: now });
      await ctx.db.insert('newsletterSubscribers', {
        email: 'target@example.com',
        subscribedAt: now,
        status: 'active',
      });
      await ctx.db.insert('tableCounts', { tableName: `cvRoasts:user:${userId}`, count: 3, updatedAt: now });
      // 90 settled voice seconds in the seeded lifetime counter.
      await ctx.db.insert('tableCounts', { tableName: voiceChargedSecondsKey(userId), count: 90, updatedAt: now });
      await ctx.db.insert('tableCounts', { tableName: VOICE_CHARGED_SECONDS_SEEDED, count: 1, updatedAt: now });

      // Newer subscriptions push the target's out of the old newest-2000 window.
      for (let i = 0; i < OLD_SUBSCRIPTION_WINDOW; i++) {
        await ctx.db.insert('billingSubscriptions', {
          userId: fillerId,
          planCode: 'pro_monthly_4900',
          status: 'canceled',
          expiresAt: now - DAY_MS,
          createdAt: now,
          updatedAt: now,
        });
      }
      return { adminId, userId };
    });

    const { page } = await listPage(t, adminId, null);
    const row = page.find((listed) => listed.id === userId);

    expect(row).toMatchObject({
      email: 'Target@Example.com',
      planCode: 'pro_monthly_4900',
      newsletterStatus: 'active',
      isBlocked: true,
      limitOverrides: { salary: 7 },
    });
    // Blocked: the server grants 0 everywhere, the override shown as set.
    expect(row?.credits.cvRoast).toEqual({ used: 3, limit: 0 });
    // 90 s of voice is charged as 2 minutes.
    expect(row?.credits.mockInterview.used).toBe(2);
    expect(row?.mockInterviewUsedIsLowerBound).toBe(false);
  });

  it('shows the allowlist under the canonical address of a sub-addressed email', async () => {
    const t = makeConvexTest();
    const { adminId, userId } = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin-vip@example.com', isAdmin: true });
      const userId = await ctx.db.insert('users', { email: 'vip+promo@example.com' });
      await ctx.db.insert('whitelistedEmails', { email: 'vip@example.com', addedAt: Date.now() });
      return { adminId, userId };
    });

    const { page } = await listPage(t, adminId, null);
    const row = page.find((listed) => listed.id === userId);

    expect(row?.isWhitelisted).toBe(true);
    expect(Object.values(row!.credits).every((credit) => credit.limit === null)).toBe(true);
  });
});

describe('admin.getUsersWithCredits pagination', () => {
  async function seedUsers(count: number) {
    const t = makeConvexTest();
    const { adminId, userIds } = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin-pages@example.com', isAdmin: true });
      const userIds: Id<'users'>[] = [];
      for (let i = 0; i < count; i++) {
        userIds.push(await ctx.db.insert('users', { email: `paged-${i}@example.com`, createdAt: i }));
      }
      return { adminId, userIds };
    });
    return { t, adminId, userIds };
  }

  it('walks every user once, newest first, with no gap or repeat between pages', async () => {
    const { t, adminId, userIds } = await seedUsers(2 * ADMIN_USERS_PAGE_MAX + 7);
    const seen: string[] = [];
    const pageSizes: number[] = [];
    let cursor: string | null = null;
    let isDone = false;
    while (!isDone) {
      const result = await listPage(t, adminId, cursor);
      pageSizes.push(result.page.length);
      expect(result.pageStatus ?? null).toBeNull();
      seen.push(...result.page.map((row) => row.id));
      cursor = result.continueCursor;
      isDone = result.isDone;
    }

    // Newest first: the last inserted user leads, the admin (inserted first) closes.
    expect(seen).toEqual([...userIds].reverse().concat(adminId));
    expect(new Set(seen).size).toBe(seen.length);
    expect(pageSizes.slice(0, 2)).toEqual([ADMIN_USERS_PAGE_MAX, ADMIN_USERS_PAGE_MAX]);
  });

  it('serves at most ADMIN_USERS_PAGE_MAX users whatever numItems asks for', async () => {
    const { t, adminId } = await seedUsers(ADMIN_USERS_PAGE_MAX + 5);

    const result = await listPage(t, adminId, null, 1000);

    expect(result.page).toHaveLength(ADMIN_USERS_PAGE_MAX);
    expect(result.isDone).toBe(false);
  });

  it('serves a fresh page of exactly numItems users without asking to split it', async () => {
    // The admin plus 49 users: exactly one full page.
    const { t, adminId } = await seedUsers(ADMIN_USERS_PAGE_MAX - 1);

    const result = await listPage(t, adminId, null);

    expect(result.page).toHaveLength(ADMIN_USERS_PAGE_MAX);
    expect(result.pageStatus ?? null).toBeNull();
  });

  // A loaded page is re-run reactively with the end it first reached, and the
  // list is newest first, so every sign-up lands inside page 1 and grows it.
  // What convex-test cannot model: it has no query journal (the re-run is
  // modelled by passing that end as endCursor), and its SplitRecommended rule
  // (rows read > numItems + 1) is not Convex's (rows read past half of
  // maximumRowsRead), so only the forced SplitRequired at the row budget is
  // checked here. The half-threshold was verified on Convex dev.
  it('forces a split of a loaded page that sign-ups grew past twice its size, whatever row budget the client asks', async () => {
    const { t, adminId } = await seedUsers(ADMIN_USERS_PAGE_MAX);
    const first = await listPage(t, adminId, null);
    expect(first.page).toHaveLength(ADMIN_USERS_PAGE_MAX);
    await t.run(async (ctx) => {
      for (let i = 0; i < ADMIN_USERS_PAGE_MAX + 20; i++) {
        await ctx.db.insert('users', { email: `late-${i}@example.com` });
      }
    });

    const grown = await asUser(t, adminId).query(api.admin.getUsersWithCredits, {
      paginationOpts: {
        numItems: ADMIN_USERS_PAGE_MAX,
        cursor: null,
        endCursor: first.continueCursor,
        maximumRowsRead: 10_000,
      },
    });

    // The budget is twice numItems plus 2: the page stops there, not at its end.
    expect(grown.page).toHaveLength(2 * ADMIN_USERS_PAGE_MAX + 2);
    expect(grown.pageStatus).toBe('SplitRequired');
    expect(grown.splitCursor).toEqual(expect.any(String));
  });
});

describe('admin.getUsersWithCredits authorization', () => {
  it.each([
    { caller: 'a signed-out visitor', identity: null },
    { caller: 'a signed-in non-admin', identity: 'user' as const },
  ])('refuses $caller', async ({ identity }) => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'plain@example.com' }));
    const caller = identity === null ? t : asUser(t, userId);

    await expect(
      caller.query(api.admin.getUsersWithCredits, { paginationOpts: { numItems: 10, cursor: null } }),
    ).rejects.toThrow();
  });
});

describe('admin.searchUsersWithCredits', () => {
  // The searched accounts are the oldest, behind a full first page of newer ones.
  async function seedSearch() {
    const t = makeConvexTest();
    const now = Date.now();
    const ids = await t.run(async (ctx) => {
      const adminId = await ctx.db.insert('users', { email: 'admin-search@example.com', isAdmin: true });
      const ana = await ctx.db.insert('users', {
        email: 'ana.lopez@example.com',
        canonicalEmailKey: 'ana.lopez@example.com',
      });
      const tagged = await ctx.db.insert('users', {
        email: 'ana+jobs@example.com',
        canonicalEmailKey: 'ana@example.com',
      });
      // A legacy row stored mixed-case; only its canonical key is lower-cased.
      const legacy = await ctx.db.insert('users', {
        email: 'Anabel@Example.com',
        canonicalEmailKey: 'anabel@example.com',
      });
      const other = await ctx.db.insert('users', {
        email: 'bruno@example.com',
        canonicalEmailKey: 'bruno@example.com',
      });
      await ctx.db.insert('billingSubscriptions', {
        userId: ana,
        planCode: 'pro_monthly_4900',
        status: 'active',
        expiresAt: now + 30 * DAY_MS,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert('newsletterSubscribers', {
        email: 'ana.lopez@example.com',
        subscribedAt: now,
        status: 'active',
      });
      for (let i = 0; i < ADMIN_USERS_PAGE_MAX + 5; i++) {
        await ctx.db.insert('users', { email: `newer-${i}@example.com`, canonicalEmailKey: `newer-${i}@example.com` });
      }
      return { adminId, ana, tagged, legacy, other };
    });
    const search = (value: string) => asUser(t, ids.adminId).query(api.admin.searchUsersWithCredits, { search: value });
    return { t, ...ids, search };
  }

  it('finds users past the first page by email prefix, whatever the case, in the list row shape', async () => {
    const { adminId, t, ana, tagged, legacy, other, search } = await seedSearch();
    const firstPage = await listPage(t, adminId, null);
    expect(firstPage.page.map((row) => row.id)).not.toContain(ana);

    const { users, hasMore } = await search('  ANA ');

    // Email order; the mixed-case legacy row is reached through its canonical key.
    expect(users.map((row) => row.id)).toEqual([tagged, ana, legacy]);
    expect(users.map((row) => row.id)).not.toContain(other);
    expect(hasMore).toBe(false);
    expect(users.find((row) => row.id === ana)).toMatchObject({
      email: 'ana.lopez@example.com',
      planCode: 'pro_monthly_4900',
      newsletterStatus: 'active',
      isBlocked: false,
    });
    expect(Object.keys(users[0]).sort()).toEqual(Object.keys(firstPage.page[0]).sort());
  });

  it('keeps the +tag of a search, matching only that sub-address', async () => {
    const { tagged, search } = await seedSearch();

    expect((await search('ana+')).users.map((row) => row.id)).toEqual([tagged]);
  });

  // Rows from before canonicalEmailKey existed have no key until its backfill runs.
  it('finds a row without a canonical key by its stored address, and a mixed-case one typed in its own case', async () => {
    const { t, search } = await seedSearch();
    const { lower, mixed } = await t.run(async (ctx) => ({
      lower: await ctx.db.insert('users', { email: 'nokey@example.com' }),
      mixed: await ctx.db.insert('users', { email: 'Legacy+Tag@Example.com' }),
    }));

    expect((await search('NoKey')).users.map((row) => row.id)).toEqual([lower]);
    expect((await search('Legacy+')).users.map((row) => row.id)).toEqual([mixed]);
    // Documented gap: another case of a key-less mixed-case address is not reached.
    expect((await search('legacy+')).users).toEqual([]);
  });

  it('returns nothing for a blank search and refuses an over-long one', async () => {
    const { search } = await seedSearch();

    expect(await search('   ')).toEqual({ users: [], hasMore: false });
    await expect(search('a'.repeat(255))).rejects.toThrow(/too long/);
  });

  it(`returns at most ${ADMIN_USER_SEARCH_MAX} rows and says more match`, async () => {
    const { search } = await seedSearch();

    const { users, hasMore } = await search('newer-');

    expect(users).toHaveLength(ADMIN_USER_SEARCH_MAX);
    expect(hasMore).toBe(true);
  });

  it.each([
    { caller: 'a signed-out visitor', identity: null },
    { caller: 'a signed-in non-admin', identity: 'user' as const },
  ])('refuses $caller', async ({ identity }) => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'plain@example.com' }));
    const caller = identity === null ? t : asUser(t, userId);

    await expect(caller.query(api.admin.searchUsersWithCredits, { search: 'plain' })).rejects.toThrow();
  });
});
