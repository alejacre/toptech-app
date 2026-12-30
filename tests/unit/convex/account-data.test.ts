// @vitest-environment node
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';

type T = ReturnType<typeof makeConvexTest>;

const BRIDGE_SECRET = 'account-data-bridge';
const EMAIL = 'ana.lopez@example.com';

async function storeFile(t: T, body: string): Promise<Id<'_storage'>> {
  return t.run((ctx) => ctx.storage.store(new NodeBlob([body], { type: 'application/pdf' }) as unknown as Blob));
}

const analysis = {
  atsScore: { score: 70, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
  overallScore: 70,
  percentile: 'top 30%',
  sixSecondVerdict: 'ok',
  sections: [],
  hardTruths: [],
  quickWins: [],
  recruiterPerspective: 'ok',
};

/** A user with data across tool, billing, auth, B2B and email-keyed tables. */
async function seedAccount(t: T, email = EMAIL) {
  const cvFileId = await storeFile(t, 'cv bytes');
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const userId = await ctx.db.insert('users', { email, normalizedEmail: email, createdAt: now });
    const sessionId = await ctx.db.insert('authSessions', { userId, expirationTime: now + 60_000 });
    await ctx.db.insert('authRefreshTokens', { sessionId, expirationTime: now + 60_000 });
    const accountId = await ctx.db.insert('authAccounts', {
      userId,
      provider: 'password',
      providerAccountId: email,
      secret: 'password-hash',
    });
    await ctx.db.insert('authVerificationCodes', { accountId, provider: 'resend-otp', code: 'c', expirationTime: now });
    await ctx.db.insert('oauthTokens', {
      accessTokenHash: `a-${email}`,
      refreshTokenHash: `r-${email}`,
      clientId: 'claude',
      userId,
      role: 'user',
      accessExpiresAt: now + 60_000,
      refreshExpiresAt: now + 60_000,
      revoked: false,
      createdAt: now,
    });
    await ctx.db.insert('cvRoasts', {
      userId,
      cvFileId,
      cvContent: 'Ana López  -  CV',
      brutalityLevel: 'honest',
      analysis,
      createdAt: now,
    });
    await ctx.db.insert('aiJobs', {
      userId,
      type: 'cvRoast',
      status: 'completed',
      systemPrompt: 'internal prompt',
      userMessage: 'Ana López  -  CV',
      toolDefinition: '{}',
      toolChoiceType: 'tool',
      model: 'gpt-5-mini',
      maxTokens: 1000,
      temperature: 0,
      createdAt: now,
    });
    await ctx.db.insert('selfMaps', {
      userId,
      preferences: {
        wants: 'People',
        avoid: 'Cold calling',
        workMode: 'hybrid',
        location: 'Madrid',
        currencyCode: 'EUR',
      },
      locale: 'es',
      roles: [],
      discarded: [],
      refinements: 0,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert('jobApplications', {
      userId,
      company: 'Acme',
      role: 'PM',
      status: 'applied',
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert('billingSubscriptions', {
      userId,
      planCode: 'pro_monthly_4900',
      status: 'active',
      stripeSubscriptionId: `sub_${email}`,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert('stripeCustomers', {
      userId,
      email,
      stripeCustomerId: `cus_${email}`,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert('newsletterSubscribers', { email, subscribedAt: now, status: 'active' });
    await ctx.db.insert('organizationProgressConsentEvents', {
      userId,
      policyVersion: 'v1',
      action: 'granted',
      scopes: ['journey_progress'],
      at: now,
    });
    await ctx.db.insert('tableCounts', { tableName: 'users', count: 2, updatedAt: now });
    await ctx.db.insert('tableCounts', { tableName: `cvRoasts:user:${userId}`, count: 1, updatedAt: now });
    await ctx.db.insert('tableCounts', { tableName: `selfMaps:user:${userId}`, count: 1, updatedAt: now });
    const selfMapsTotal = await ctx.db
      .query('tableCounts')
      .withIndex('by_tableName', (q) => q.eq('tableName', 'selfMaps'))
      .first();
    if (selfMapsTotal) await ctx.db.patch(selfMapsTotal._id, { count: selfMapsTotal.count + 1 });
    else await ctx.db.insert('tableCounts', { tableName: 'selfMaps', count: 1, updatedAt: now });
    return { userId, sessionId };
  });
  return { ...ids, cvFileId, asUser: t.withIdentity({ subject: `${ids.userId}|${ids.sessionId}` }) };
}

async function countRows(t: T, userId: Id<'users'>, email: string) {
  return t.run(async (ctx) => ({
    user: await ctx.db.get(userId),
    sessions: (await ctx.db.query('authSessions').collect()).filter((row) => row.userId === userId).length,
    refreshTokens: (await ctx.db.query('authRefreshTokens').collect()).length,
    accounts: (await ctx.db.query('authAccounts').collect()).filter((row) => row.userId === userId).length,
    codes: (await ctx.db.query('authVerificationCodes').collect()).length,
    oauthTokens: (await ctx.db.query('oauthTokens').collect()).filter((row) => row.userId === userId).length,
    cvRoasts: (await ctx.db.query('cvRoasts').collect()).filter((row) => row.userId === userId).length,
    aiJobs: (await ctx.db.query('aiJobs').collect()).filter((row) => row.userId === userId).length,
    jobApplications: (await ctx.db.query('jobApplications').collect()).filter((row) => row.userId === userId).length,
    subscriptions: (await ctx.db.query('billingSubscriptions').collect()).filter((row) => row.userId === userId).length,
    newsletter: (await ctx.db.query('newsletterSubscribers').collect()).filter((row) => row.email === email).length,
    consentEvents: (await ctx.db.query('organizationProgressConsentEvents').collect()).filter(
      (row) => row.userId === userId,
    ).length,
  }));
}

describe('self-service account deletion', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
    vi.useFakeTimers();
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.useRealTimers();
  });

  it('erases every user-owned row and stored file, and leaves other accounts alone', async () => {
    const t = makeConvexTest();
    const ana = await seedAccount(t);
    const other = await seedAccount(t, 'otro@example.com');

    await ana.asUser.mutation(api.accountData.deleteMyAccount, { bridgeSecret: BRIDGE_SECRET, confirmation: EMAIL });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await countRows(t, ana.userId, EMAIL)).toEqual({
      user: null,
      sessions: 0,
      refreshTokens: 1,
      accounts: 0,
      codes: 1,
      oauthTokens: 0,
      cvRoasts: 0,
      aiJobs: 0,
      jobApplications: 0,
      subscriptions: 0,
      newsletter: 0,
      consentEvents: 0,
    });
    const fileLeft = await t.run((ctx) => ctx.storage.getUrl(ana.cvFileId));
    expect(fileLeft).toBeNull();
    expect(await t.run((ctx) => ctx.storage.getUrl(other.cvFileId))).not.toBeNull();
    expect((await countRows(t, other.userId, 'otro@example.com')).cvRoasts).toBe(1);

    const counters = await t.run((ctx) => ctx.db.query('tableCounts').collect());
    expect(counters.find((row) => row.tableName === 'users')?.count).toBe(1);
    expect(counters.find((row) => row.tableName === 'selfMaps')?.count).toBe(1);
    expect(counters.some((row) => row.tableName.endsWith(`:user:${ana.userId}`))).toBe(false);
  });

  it('revokes sign-in and OAuth tokens before the background erasure runs', async () => {
    const t = makeConvexTest();
    const ana = await seedAccount(t);

    await ana.asUser.mutation(api.accountData.deleteMyAccount, {
      bridgeSecret: BRIDGE_SECRET,
      confirmation: 'eliminar',
    });

    const now = await countRows(t, ana.userId, EMAIL);
    expect(now).toMatchObject({ sessions: 0, accounts: 0, oauthTokens: 0, cvRoasts: 1 });
    expect(now.user?.deletionRequestedAt).toBeTypeOf('number');
  });

  it('rejects a confirmation that is neither the email nor ELIMINAR', async () => {
    const t = makeConvexTest();
    const ana = await seedAccount(t);

    await expect(
      ana.asUser.mutation(api.accountData.deleteMyAccount, {
        bridgeSecret: BRIDGE_SECRET,
        confirmation: 'otro@example.com',
      }),
    ).rejects.toThrow(/ACCOUNT_DELETE_CONFIRMATION_MISMATCH/);
    expect((await countRows(t, ana.userId, EMAIL)).sessions).toBe(1);
  });

  it('is only reachable through the server bridge', async () => {
    const t = makeConvexTest();
    const ana = await seedAccount(t);

    await expect(
      ana.asUser.mutation(api.accountData.deleteMyAccount, { bridgeSecret: 'wrong', confirmation: EMAIL }),
    ).rejects.toThrow(/Unauthorized server-bridge call/);
  });

  it('blocks the owner of an active organization and reports it in the preflight', async () => {
    const t = makeConvexTest();
    const ana = await seedAccount(t);
    await t.run((ctx) =>
      ctx.db.insert('organizations', {
        name: 'Escuela Norte',
        slug: 'escuela-norte',
        status: 'active',
        ownerUserId: ana.userId,
        isActive: true,
        createdBy: ana.userId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );

    const preflight = await ana.asUser.query(api.accountData.getDeletionPreflight, {});
    expect(preflight).toEqual({
      blockers: ['ACCOUNT_DELETE_ORGANIZATION_OWNER'],
      ownedOrganizations: ['Escuela Norte'],
      liveSubscriptionIds: [`sub_${EMAIL}`],
    });
    await expect(
      ana.asUser.mutation(api.accountData.deleteMyAccount, { bridgeSecret: BRIDGE_SECRET, confirmation: EMAIL }),
    ).rejects.toThrow(/ACCOUNT_DELETE_ORGANIZATION_OWNER/);
  });

  it('never touches rows of another account whose email only differs by a +tag or is linked to it', async () => {
    const t = makeConvexTest();
    const tagged = await seedAccount(t, 'ana+tt@example.com');
    const ana = await seedAccount(t, 'ana@example.com');
    await t.run(async (ctx) => {
      await ctx.db.patch(tagged.userId, { normalizedEmail: 'ana@example.com' });
      const now = Date.now();
      const organizationId = await ctx.db.insert('organizations', {
        name: 'Escuela',
        slug: 'escuela',
        status: 'active',
        createdBy: ana.userId,
        ownerUserId: ana.userId,
        createdAt: now,
        updatedAt: now,
      });
      // Same address as the deleting account, but already accepted by Ana.
      await ctx.db.insert('organizationMemberships', {
        organizationId,
        email: 'ana+tt@example.com',
        userId: ana.userId,
        role: 'student',
        status: 'active',
        invitedBy: ana.userId,
        invitedAt: now,
        updatedAt: now,
      });
    });

    await tagged.asUser.mutation(api.accountData.deleteMyAccount, {
      bridgeSecret: BRIDGE_SECRET,
      confirmation: 'ELIMINAR',
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect((await countRows(t, tagged.userId, 'ana+tt@example.com')).user).toBeNull();
    expect(await countRows(t, ana.userId, 'ana@example.com')).toMatchObject({ newsletter: 1, cvRoasts: 1 });
    expect(await t.run((ctx) => ctx.db.query('organizationMemberships').collect())).toHaveLength(1);
  });

  it('removes the student side of B2B data and keeps tenant records', async () => {
    const t = makeConvexTest();
    const ana = await seedAccount(t);
    const admin = await seedAccount(t, 'admin@escuela.es');
    const ids = await t.run(async (ctx) => {
      const now = Date.now();
      const organizationId = await ctx.db.insert('organizations', {
        name: 'Escuela Norte',
        slug: 'escuela-norte',
        status: 'active',
        ownerUserId: admin.userId,
        createdBy: admin.userId,
        createdAt: now,
        updatedAt: now,
      });
      const cohortId = await ctx.db.insert('cohorts', {
        organizationId,
        name: '2026',
        status: 'active',
        createdBy: admin.userId,
        createdAt: now,
        updatedAt: now,
      });
      const base = {
        organizationId,
        role: 'student' as const,
        invitedBy: admin.userId,
        invitedAt: now,
        updatedAt: now,
      };
      await ctx.db.insert('organizationMemberships', { ...base, email: EMAIL, userId: ana.userId, status: 'active' });
      await ctx.db.insert('cohortEnrollments', {
        organizationId,
        cohortId,
        email: EMAIL,
        status: 'invited',
        invitedBy: admin.userId,
        invitedAt: now,
        updatedAt: now,
      });
      return { organizationId, cohortId };
    });

    await ana.asUser.mutation(api.accountData.deleteMyAccount, { bridgeSecret: BRIDGE_SECRET, confirmation: EMAIL });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const left = await t.run(async (ctx) => ({
      organization: await ctx.db.get(ids.organizationId),
      cohort: await ctx.db.get(ids.cohortId),
      memberships: await ctx.db.query('organizationMemberships').collect(),
      enrollments: await ctx.db.query('cohortEnrollments').collect(),
    }));
    expect(left.organization).not.toBeNull();
    expect(left.cohort).not.toBeNull();
    expect(left.memberships).toEqual([]);
    expect(left.enrollments).toEqual([]);
  });
});

describe('self-service data export', () => {
  async function exportAll(asUser: Awaited<ReturnType<typeof seedAccount>>['asUser']) {
    const tables: Record<string, Record<string, unknown>[]> = {};
    const files: { table: string; storageId: string }[] = [];
    let position = undefined as Parameters<typeof asUser.query<typeof api.accountData.exportPage>>[1]['position'];
    for (let calls = 0; calls < 500; calls += 1) {
      const page = await asUser.query(api.accountData.exportPage, position ? { position } : {});
      if (page.table) (tables[page.table] ??= []).push(...page.rows);
      files.push(...page.files);
      if (!page.next) return { tables, files };
      position = page.next;
    }
    throw new Error('export did not finish');
  }

  it('returns the caller’s rows across tables without secrets or other accounts', async () => {
    const t = makeConvexTest();
    const ana = await seedAccount(t);
    await seedAccount(t, 'otro@example.com');

    const { tables, files } = await exportAll(ana.asUser);

    expect(tables.users).toEqual([expect.objectContaining({ email: EMAIL })]);
    expect(tables.cvRoasts).toEqual([expect.objectContaining({ cvContent: 'Ana López  -  CV' })]);
    expect(tables.jobApplications).toEqual([expect.objectContaining({ company: 'Acme' })]);
    expect(tables.newsletterSubscribers).toEqual([expect.objectContaining({ email: EMAIL })]);
    expect(tables.aiJobs).toEqual([expect.objectContaining({ userMessage: 'Ana López  -  CV' })]);
    expect(tables.aiJobs[0]).not.toHaveProperty('systemPrompt');
    expect(tables.authAccounts[0]).not.toHaveProperty('secret');
    expect(tables.oauthTokens[0]).not.toHaveProperty('accessTokenHash');
    expect(files).toEqual([expect.objectContaining({ table: 'cvRoasts', storageId: ana.cvFileId })]);
    expect(JSON.stringify(tables)).not.toContain('otro@example.com');
  });

  it('requires a signed-in caller', async () => {
    const t = makeConvexTest();
    await expect(t.query(api.accountData.exportPage, {})).rejects.toThrow(/Not authenticated/);
  });
});
