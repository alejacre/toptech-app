// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

type T = ReturnType<typeof makeConvexTest>;
const NOW = new Date('2026-10-25T12:00:00Z').getTime();

async function seedAccount(t: T) {
  return t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'retention@example.com' });
    const accountId = await ctx.db.insert('authAccounts', {
      userId,
      provider: 'password',
      providerAccountId: 'retention@example.com',
      secret: 'test-password-hash',
    });
    return { userId, accountId };
  });
}

async function authState(t: T) {
  return t.run(async (ctx) => ({
    users: await ctx.db.query('users').collect(),
    accounts: await ctx.db.query('authAccounts').collect(),
    sessions: await ctx.db.query('authSessions').collect(),
    refreshTokens: await ctx.db.query('authRefreshTokens').collect(),
    verificationCodes: await ctx.db.query('authVerificationCodes').collect(),
    verifiers: await ctx.db.query('authVerifiers').collect(),
    scheduled: await ctx.db.system.query('_scheduled_functions').collect(),
  }));
}

describe('auth retention', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it.each([{}, { dryRun: true }])(
    'reports bounded counts without changing auth or scheduling work: %j',
    async (args) => {
      const t = makeConvexTest();
      const { userId, accountId } = await seedAccount(t);
      await t.run(async (ctx) => {
        const sessionId = await ctx.db.insert('authSessions', { userId, expirationTime: NOW - 1 });
        await ctx.db.insert('authRefreshTokens', { sessionId, expirationTime: NOW - 1 });
        await ctx.db.insert('authVerifiers', { sessionId, signature: 'test-pkce-signature' });
        await ctx.db.insert('authVerificationCodes', {
          accountId,
          provider: 'password',
          code: 'test-code-hash',
          expirationTime: NOW - 1,
          emailVerified: 'retention@example.com',
        });
      });
      const before = await authState(t);

      expect(await t.mutation(internal.authRetention.purgeExpired, args)).toEqual({
        dryRun: true,
        matched: { refreshTokens: 1, verificationCodes: 1, sessions: 1, verifiers: 1 },
        backlog: false,
      });
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      expect(await authState(t)).toEqual(before);
    },
  );

  it('removes expired state while preserving live sessions and descendants of an expired token', async () => {
    const t = makeConvexTest();
    const { userId, accountId } = await seedAccount(t);
    const expired = await t.run(async (ctx) => {
      const expiredSession = await ctx.db.insert('authSessions', { userId, expirationTime: NOW - 1 });
      const futureSession = await ctx.db.insert('authSessions', { userId, expirationTime: NOW + 60_000 });
      const expiredParent = await ctx.db.insert('authRefreshTokens', {
        sessionId: futureSession,
        expirationTime: NOW - 1,
        firstUsedTime: NOW - 20_000,
      });
      await ctx.db.insert('authRefreshTokens', {
        sessionId: futureSession,
        expirationTime: NOW + 60_000,
        parentRefreshTokenId: expiredParent,
      });
      // A used/revoked token remains part of the library's replay-detection tree.
      await ctx.db.insert('authRefreshTokens', {
        sessionId: futureSession,
        expirationTime: NOW + 60_000,
        firstUsedTime: NOW - 20_000,
      });
      const expiredToken = await ctx.db.insert('authRefreshTokens', {
        sessionId: expiredSession,
        expirationTime: NOW - 1,
      });
      const sessionToken = await ctx.db.insert('authRefreshTokens', {
        sessionId: expiredSession,
        expirationTime: NOW + 60_000,
      });
      const expiredVerifier = await ctx.db.insert('authVerifiers', {
        sessionId: expiredSession,
        signature: 'expired-pkce',
      });
      await ctx.db.insert('authVerifiers', { sessionId: futureSession, signature: 'live-pkce' });
      await ctx.db.insert('authVerifiers', { signature: 'sessionless-pkce' });
      const expiredCode = await ctx.db.insert('authVerificationCodes', {
        accountId,
        provider: 'password',
        code: 'expired-code',
        expirationTime: NOW - 1,
      });
      await ctx.db.insert('authVerificationCodes', {
        accountId,
        provider: 'password',
        code: 'live-code',
        expirationTime: NOW + 60_000,
      });
      return { expiredSession, expiredParent, expiredToken, sessionToken, expiredVerifier, expiredCode };
    });
    const before = await authState(t);

    expect(await t.mutation(internal.authRetention.purgeExpired, { dryRun: false })).toEqual({
      dryRun: false,
      matched: { refreshTokens: 3, verificationCodes: 1, sessions: 1, verifiers: 1 },
      backlog: false,
    });
    expect(await authState(t)).toEqual({
      ...before,
      sessions: before.sessions.filter((row) => row._id !== expired.expiredSession),
      refreshTokens: before.refreshTokens.filter(
        (row) => ![expired.expiredParent, expired.expiredToken, expired.sessionToken].includes(row._id),
      ),
      verificationCodes: before.verificationCodes.filter((row) => row._id !== expired.expiredCode),
      verifiers: before.verifiers.filter((row) => row._id !== expired.expiredVerifier),
    });
  });

  it('keeps sessions, refresh tokens and codes exactly at expiry, then removes them one millisecond later', async () => {
    const t = makeConvexTest();
    const { userId, accountId } = await seedAccount(t);
    await t.run(async (ctx) => {
      const sessionId = await ctx.db.insert('authSessions', { userId, expirationTime: NOW });
      await ctx.db.insert('authRefreshTokens', { sessionId, expirationTime: NOW });
      await ctx.db.insert('authVerifiers', { sessionId, signature: 'boundary-pkce' });
      await ctx.db.insert('authVerificationCodes', {
        accountId,
        provider: 'password',
        code: 'boundary-code',
        expirationTime: NOW,
      });
    });
    const before = await authState(t);

    expect(await t.mutation(internal.authRetention.purgeExpired, { dryRun: false })).toEqual({
      dryRun: false,
      matched: { refreshTokens: 0, verificationCodes: 0, sessions: 0, verifiers: 0 },
      backlog: false,
    });
    expect(await authState(t)).toEqual(before);

    vi.setSystemTime(NOW + 1);
    expect(await t.mutation(internal.authRetention.purgeExpired, { dryRun: false })).toEqual({
      dryRun: false,
      matched: { refreshTokens: 1, verificationCodes: 1, sessions: 1, verifiers: 1 },
      backlog: false,
    });
    expect(await authState(t)).toEqual({
      ...before,
      sessions: [],
      refreshTokens: [],
      verificationCodes: [],
      verifiers: [],
    });
  });

  it('executes the same reviewed batch when session tokens overlap the global expiry scan', async () => {
    const t = makeConvexTest();
    const { userId } = await seedAccount(t);
    await t.run(async (ctx) => {
      const expiredSession = await ctx.db.insert('authSessions', { userId, expirationTime: NOW - 1 });
      const liveSession = await ctx.db.insert('authSessions', { userId, expirationTime: NOW + 60_000 });
      for (let i = 0; i < 50; i += 1) {
        await ctx.db.insert('authRefreshTokens', { sessionId: expiredSession, expirationTime: NOW - 2 });
      }
      for (let i = 0; i < 300; i += 1) {
        await ctx.db.insert('authRefreshTokens', { sessionId: liveSession, expirationTime: NOW - 1 });
      }
    });
    expect((await t.mutation(internal.authRetention.purgeExpired, {})).matched.refreshTokens).toBe(200);
    expect((await t.mutation(internal.authRetention.purgeExpired, { dryRun: false })).matched.refreshTokens).toBe(200);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });

  it('chains bounded pages until every expired row drains, keeping parents while their tokens remain', async () => {
    const t = makeConvexTest();
    const { userId, accountId } = await seedAccount(t);
    const { futureSession, busySession } = await t.run(async (ctx) => {
      const futureSession = await ctx.db.insert('authSessions', { userId, expirationTime: NOW + 60_000 });
      await ctx.db.insert('authRefreshTokens', { sessionId: futureSession, expirationTime: NOW + 60_000 });
      await ctx.db.insert('authVerificationCodes', {
        accountId,
        provider: 'password',
        code: 'kept-code',
        expirationTime: NOW + 60_000,
      });
      await ctx.db.insert('authVerifiers', { sessionId: futureSession, signature: 'kept-verifier' });
      for (let i = 0; i < 201; i += 1) {
        await ctx.db.insert('authRefreshTokens', { sessionId: futureSession, expirationTime: NOW - 1 });
        await ctx.db.insert('authVerificationCodes', {
          accountId,
          provider: 'password',
          code: `expired-code-${i}`,
          expirationTime: NOW - 1,
        });
      }
      const busySession = await ctx.db.insert('authSessions', { userId, expirationTime: NOW - 1 });
      for (let i = 0; i < 121; i += 1) {
        await ctx.db.insert('authRefreshTokens', { sessionId: busySession, expirationTime: NOW + 60_000 });
      }
      for (let i = 0; i < 61; i += 1) {
        await ctx.db.insert('authVerifiers', { sessionId: busySession, signature: `busy-verifier-${i}` });
      }
      for (let i = 0; i < 10; i += 1) {
        const sessionId = await ctx.db.insert('authSessions', { userId, expirationTime: NOW - 1 });
        await ctx.db.insert('authRefreshTokens', { sessionId, expirationTime: NOW + 60_000 });
        await ctx.db.insert('authVerifiers', { sessionId, signature: `expired-session-verifier-${i}` });
      }
      return { futureSession, busySession };
    });
    const before = await authState(t);

    expect(await t.mutation(internal.authRetention.purgeExpired, {})).toEqual({
      dryRun: true,
      matched: { refreshTokens: 259, verificationCodes: 200, sessions: 9, verifiers: 9 },
      backlog: true,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await authState(t)).toEqual(before);

    expect(await t.mutation(internal.authRetention.purgeExpired, { dryRun: false })).toEqual({
      dryRun: false,
      matched: { refreshTokens: 259, verificationCodes: 200, sessions: 9, verifiers: 9 },
      backlog: true,
    });
    const firstBatch = await authState(t);
    expect(firstBatch.sessions).toHaveLength(3);
    expect(firstBatch.sessions.some((row) => row._id === busySession)).toBe(true);
    expect(firstBatch.refreshTokens.filter((row) => row.sessionId === busySession)).toHaveLength(71);
    expect(firstBatch.refreshTokens.filter((row) => row.expirationTime < NOW)).toHaveLength(1);
    expect(firstBatch.verificationCodes.filter((row) => row.expirationTime < NOW)).toHaveLength(1);
    expect(firstBatch.verifiers.filter((row) => row.sessionId === busySession)).toHaveLength(61);
    expect(firstBatch.scheduled.filter((row) => row.state.kind === 'pending')).toHaveLength(1);

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const drained = await authState(t);
    expect(drained.users).toEqual(before.users);
    expect(drained.accounts).toEqual(before.accounts);
    expect(drained.sessions).toEqual(before.sessions.filter((row) => row._id === futureSession));
    expect(drained.refreshTokens).toEqual(
      before.refreshTokens.filter((row) => row.sessionId === futureSession && row.expirationTime > NOW),
    );
    expect(drained.verificationCodes).toEqual(before.verificationCodes.filter((row) => row.code === 'kept-code'));
    expect(drained.verifiers).toEqual(before.verifiers.filter((row) => row.sessionId === futureSession));
    expect(drained.scheduled.some((row) => row.state.kind === 'pending')).toBe(false);
    expect(await t.mutation(internal.authRetention.purgeExpired, {})).toEqual({
      dryRun: true,
      matched: { refreshTokens: 0, verificationCodes: 0, sessions: 0, verifiers: 0 },
      backlog: false,
    });
  });

  it('keeps an expired parent until its verifier pages drain', async () => {
    const t = makeConvexTest();
    const { userId } = await seedAccount(t);
    const sessionId = await t.run(async (ctx) => {
      const sessionId = await ctx.db.insert('authSessions', { userId, expirationTime: NOW - 1 });
      for (let i = 0; i < 51; i += 1) {
        await ctx.db.insert('authVerifiers', { sessionId, signature: `verifier-${i}` });
      }
      await ctx.db.insert('authVerifiers', { signature: 'unlinked-verifier' });
      return sessionId;
    });

    expect(await t.mutation(internal.authRetention.purgeExpired, { dryRun: false })).toEqual({
      dryRun: false,
      matched: { refreshTokens: 0, verificationCodes: 0, sessions: 0, verifiers: 50 },
      backlog: true,
    });
    expect(await t.run((ctx) => ctx.db.get(sessionId))).not.toBeNull();
    expect((await authState(t)).verifiers.filter((row) => row.sessionId === sessionId)).toHaveLength(1);

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await t.run((ctx) => ctx.db.get(sessionId))).toBeNull();
    expect((await authState(t)).verifiers).toEqual([expect.objectContaining({ signature: 'unlinked-verifier' })]);
  });
});
